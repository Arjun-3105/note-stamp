import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { callAI, formatAIErrorResponse } from '@/lib/ai';
import { parseAiJson } from '@/lib/json';
import { listNotesBySource } from '@/lib/db/notes';
import { getSourceChunks, buildSourceCoverageContext } from '@/lib/source-chunks';
import { verifySourceAccess } from '@/lib/auth/workspace';
import { guardAI } from '@/lib/ai-guard';
import { createQuiz } from '@/lib/db/quizzes';
import {
  GeneratedQuizSchema,
  sanitizeQuestions,
  sanitizeAssignment,
  shuffleQuestion,
  toPublicQuestions,
  CERT_THRESHOLD,
} from '@/lib/credentials/quiz';

export const maxDuration = 120;

export interface QuizGenBody {
  sourceId: string;
  scope?: 'entire' | 'chunk';
  chunkIndex?: number;
  includeNotes?: boolean;
  numQuestions?: number;
}

const ANTI_CHEATING_SYSTEM = `You are a Coursera-style assessment guardian. Your job is to generate questions that are CHEAT-RESISTANT:
- Every question must require SYNTHESIS, not lookup. No question answerable by copying a single sentence.
- Correct answer must not be verbatim in source — paraphrase Distractors to avoid string-match cheating.
- Randomize option order; ensure plausible distractors are based on common misconceptions.
- Add an HONOR PLEDGE preamble that will be shown to learners: they must certify work is their own, no AI/copy-paste allowed during exam.
- Questions must be self-contained and reference concepts, not source line numbers.
- For coding topics, practical questions must require REASONING about code, not just recalling code snippets.`;

const CODING_KEYWORDS = /(code|programming|function|api|hook|react|node|python|javascript|typescript|java|frontend|backend|framework|algorithm|variable|loop|array|object|class|component|sandbox|git|deploy)/i;

function detectCodingTopic(title: string, excerpt: string): boolean {
  return CODING_KEYWORDS.test(title + ' ' + excerpt.slice(0, 4000));
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = (await req.json().catch(() => ({}))) as QuizGenBody;
    if (!body.sourceId) return NextResponse.json({ error: 'sourceId required' }, { status: 400 });

    let source;
    try {
      source = await verifySourceAccess(body.sourceId, userId);
    } catch {
      return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    }
    if (source.status !== 'ready') {
      return NextResponse.json({ error: 'This source is still processing or failed to import.' }, { status: 409 });
    }

    const guard = await guardAI(userId, 'generation');
    if (!guard.ok) return guard.response;

    let fullContext: string | null = null;
    let scopeLabel = 'entire content';
    if (body.scope === 'chunk' && typeof body.chunkIndex === 'number') {
      const chunks = await getSourceChunks(body.sourceId);
      const c = chunks.find(x => x.chunkIndex === body.chunkIndex);
      if (c) {
        fullContext = `[${c.headingPath?.join(' > ') || c.sectionTitle || 'Chunk ' + (c.chunkIndex + 1)} | Chunk ${c.chunkIndex + 1}]\n${c.text}`;
        scopeLabel = `chunk ${body.chunkIndex + 1} only`;
      }
    }
    if (!fullContext) {
      // Balanced sample of the whole source (plus section summaries when available).
      fullContext = await buildSourceCoverageContext(body.sourceId, 58000);
    }
    if (!fullContext) return NextResponse.json({ error: 'Source content not found' }, { status: 404 });

    let notesContext = '';
    if (body.includeNotes !== false) {
      try {
        const notes = await listNotesBySource(body.sourceId);
        const n = notes
          .filter(x => x.userId === userId)
          .map(x => x.content.replace(/<[^>]*>/g, ' ').slice(0, 3000))
          .join('\n---\n')
          .slice(0, 6000);
        if (n.trim().length > 30) notesContext = `\n\n=== USER NOTES (incorporate as additional context; do not contradict source) ===\n${n}`;
      } catch {}
    }

    const isCoding = detectCodingTopic(source.title, fullContext);
    const numQuestions = Math.max(5, Math.min(20, body.numQuestions ?? (body.scope === 'chunk' ? 8 : 12)));

    const prompt = `
${ANTI_CHEATING_SYSTEM}

You are a senior assessment designer for LearnLoop — the final quiz that gates a verifiable certificate. Generations must be rigorous, detailed, and certification-worthy.

Source: "${source.title}" (${source.sourceType})
Scope: ${scopeLabel}
Full content excerpt (${fullContext.length} chars):
${fullContext}${notesContext}

===== INSTRUCTIONS =====
1) Topic detection: set "isCodingTopic" = ${isCoding} (heuristic). Confirm or override based on actual content. If true, course is coding-related.
2) For theoretical part (ALWAYS generate): create ${numQuestions} Coursera-style MCQ questions that:
   - Cover the ENTIRE content when scope=entire (not just intro). Ensure breadth + depth.
   - Multiple difficulty: 30% recall, 40% application/analysis, 30% synthesis/evaluation (Bloom).
   - Each question: 4 options, exactly 1 correct, plausible distractors from misconceptions, detailed explanation why correct + why each distractor is wrong.
   - Anti-cheat: no verbatim copy from source; paraphrase; require reasoning.
   - Include citation hint (chunkLabel) copied from the excerpt labels; it is used internally and never shown during the exam.
   - Do NOT signal the answer by length or wording: make all four options similar in length and style.

3) For coding part (ONLY if isCodingTopic=true):
   - Generate "assignment" with: title, description (3-4 sentences), track (frontend/backend/fullstack), requirements (4-5 functional), checkpoints (5-7 grep-verifiable), hint, starterIdea, sandboxHint.
   - Requirements must cite exact APIs/hooks/patterns from source.
   - Checkpoints must be MACHINE-VERIFIABLE (e.g. "fetch() call present", "useState imported").
   - sandboxHint: If learner has no production app, instruct to use the LearnLoop Sandbox for coding (Pyodide/Code runner) to attempt assignment. Example: "No repo? Open the Sandbox tab, create app.py/index.html, paste code, run & iterate."
   - The assignment is PART of certification — theory + practical must both pass.

4) Anti-cheating artifact: produce "honorPledge" (Coursera-style text learner must accept) and "proctoringNotice" (system prompt reminder shown before quiz: no external AI, no copy-paste, timed?).

Return ONLY valid JSON:
{
  "isCodingTopic": boolean,
  "topic": "string — main subject",
  "honorPledge": "string — coursera-style pledge (2-3 sentences, checkbox style)",
  "proctoringNotice": "string — SYSTEM reminder shown at quiz start (e.g. 'This is a certification exam...')",
  "theoryQuiz": [
    {
      "id": "q1",
      "question": "string",
      "options": ["A","B","C","D"],
      "correctIndex": 0,
      "explanation": "string — why correct is correct and why distractors fail",
      "difficulty": "easy|medium|hard",
      "concept": "string — concept tag",
      "chunkLabel": "string"
    }
  ],
  "assignment": { // only if isCodingTopic true else null
    "title": "string",
    "description": "string",
    "track": "frontend|backend|fullstack",
    "requirements": ["string"],
    "checkpoints": ["string"],
    "hint": "string",
    "starterIdea": "string",
    "sandboxHint": "string"
  }
}
Rules: theoryQuiz length MUST be ${numQuestions}. Valid JSON only.
`.trim();

    const result = await callAI({
      systemPrompt: 'You are a senior assessment designer for certification exams. Return ONLY valid JSON. ' + ANTI_CHEATING_SYSTEM,
      userPrompt: prompt,
      jsonMode: true,
      maxTokens: 8192,
      temperature: 0.4,
      tier: 'smart',
      usage: { userId, route: 'quiz/generate' },
    });

    const raw = GeneratedQuizSchema.safeParse(parseAiJson<unknown>(result.content));
    if (!raw.success) throw new Error('Quiz generator returned an invalid structure');
    const data = raw.data;

    const questions = sanitizeQuestions(data.theoryQuiz).slice(0, numQuestions).map(q => shuffleQuestion(q));
    if (questions.length < Math.min(5, numQuestions)) {
      throw new Error(`Quiz generator returned only ${questions.length} valid questions`);
    }

    const codingTopic = Boolean(data.isCodingTopic);
    const assignment = codingTopic ? sanitizeAssignment(data.assignment) : null;
    if (assignment && !assignment.sandboxHint) {
      assignment.sandboxHint =
        'No production app yet? Use the Sandbox tab to code and run your solution, then push it to a GitHub repo for verification.';
    }
    const requiresAssignment = Boolean(assignment);
    const topic = (data.topic || source.title).slice(0, 200);

    const quiz = await createQuiz({
      userId,
      sourceId: body.sourceId,
      workspaceId: source.workspaceId,
      topic,
      questions,
      assignment,
      isCoding: requiresAssignment,
    });

    return NextResponse.json({
      quizId: quiz.$id,
      sourceId: body.sourceId,
      isCodingTopic: requiresAssignment,
      topic,
      honorPledge:
        data.honorPledge ||
        'I pledge that this work is my own. I will not copy answers or use outside AI during this certification quiz.',
      proctoringNotice:
        data.proctoringNotice ||
        'This is a certification exam. Answers are graded on the server and the attempt is recorded.',
      theoryQuiz: toPublicQuestions(questions),
      assignment,
      certificateThreshold: CERT_THRESHOLD,
      totalQuestions: questions.length,
      requiresAssignment,
      expiresAt: quiz.expiresAt,
    });
  } catch (e) {
    console.error('[quiz/generate] error', e);
    const { response, status } = formatAIErrorResponse(e, 'Failed to generate quiz');
    return NextResponse.json(response, { status });
  }
}
