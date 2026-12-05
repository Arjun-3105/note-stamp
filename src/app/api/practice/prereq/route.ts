import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { callAI, formatAIErrorResponse } from '@/lib/ai';
import { parseAiJson } from '@/lib/json';
import { getLocalRoadmap } from '@/lib/local-db';
import { verifySourceAccess } from '@/lib/auth/workspace';
import { guardAI } from '@/lib/ai-guard';

export const maxDuration = 60;

const QuestionSchema = z.object({
  question: z.string().max(2000),
  options: z.array(z.string().max(600)).min(2).max(6),
  correctIndex: z.number().int().min(0),
  explanation: z.string().max(3000).optional().default(''),
  concept: z.string().max(200).optional(),
});

const BodySchema = z.object({
  sourceId: z.string().uuid(),
  sourceTitle: z.string().max(300).optional(),
  mode: z.enum(['generate', 'submit']).optional(),
  answers: z.array(z.number().int().nullable()).max(30).optional(),
  questions: z.array(QuestionSchema).min(1).max(30).optional(),
});

interface PrereqQuestionRaw {
  id?: string;
  question?: unknown;
  options?: unknown;
  correctIndex?: unknown;
  explanation?: unknown;
  concept?: unknown;
  difficulty?: unknown;
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = BodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    const body = parsed.data;

    let source;
    try {
      source = await verifySourceAccess(body.sourceId, userId);
    } catch {
      return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    }

    const guard = await guardAI(userId, 'generation');
    if (!guard.ok) return guard.response;

    // SUBMIT path: analyze answers & suggest focus topics
    if (body.mode === 'submit' && Array.isArray(body.questions) && Array.isArray(body.answers)) {
      const qs = body.questions;
      const ans = body.answers;
      let correct = 0;
      const wrongConcepts: string[] = [];
      const correctConcepts: string[] = [];
      qs.forEach((q, i) => {
        if (ans[i] === q.correctIndex) { correct += 1; if (q.concept) correctConcepts.push(q.concept); }
        else if (q.concept) wrongConcepts.push(q.concept);
      });
      const pct = Math.round((correct / qs.length) * 100);

      const prompt = `
You are a diagnostic tutor. Student took a PREREQUISITE quiz for "${source.title}".
Score: ${pct}% (${correct}/${qs.length})

Wrong concepts: ${wrongConcepts.join(', ') || 'none'}
Correct concepts: ${correctConcepts.join(', ') || 'none'}

Questions detail:
${qs.map((q, i) => { const a = ans[i]; return `Q${i+1} [${q.concept||'?'}]: ${q.question} — Correct: ${q.options[q.correctIndex] ?? '?'} — Student: ${typeof a === 'number' ? (q.options[a] ?? 'skipped') : 'skipped'} — ${a===q.correctIndex?'CORRECT':'WRONG'}`; }).join('\n')}

Return ONLY valid JSON:
{
  "score": number,
  "level": "beginner|intermediate|ready",
  "overall": "2 sentence diagnostic",
  "weakTopics": [{"concept":"...","why":"...","action":"specific resource or drill"}],
  "strongTopics": ["..."],
  "nextFocus": "single most important topic to study before starting main source",
  "studyPlan": ["step1","step2","step3"]
}
`.trim();

      const result = await callAI({
        systemPrompt: 'You are a diagnostic learning coach. Return ONLY valid JSON.',
        userPrompt: prompt,
        jsonMode: true,
        maxTokens: 1000,
        tier: 'fast',
        usage: { userId, route: 'practice/prereq' },
      });
      const analysis = parseAiJson<Record<string, unknown>>(result.content);
      return NextResponse.json({ mode: 'analysis', score: pct, correct, total: qs.length, analysis });
    }

    // GENERATE path: produce prereq quiz only (quiz-only currently)
    let prereqContext = '';
    try {
      const cached = await getLocalRoadmap(body.sourceId + '_prereqs', false);
      if (cached?.nodes) {
        prereqContext = (cached.nodes as Array<{ label?: string; description?: string }>)
          .map(n => `${n.label ?? ''}: ${n.description ?? ''}`).join('; ').slice(0, 4000);
      }
    } catch {}

    if (!prereqContext) {
      try {
        const meta = JSON.parse(source.metadata as unknown as string || '{}');
        prereqContext = meta.summary ? JSON.stringify(meta.summary).slice(0, 3000) : source.title;
      } catch { prereqContext = source.title; }
    }

    const sourceTitle = body.sourceTitle || source.title;

    const prompt = `
You are a prerequisite diagnostician. For a source titled "${sourceTitle}" (${source.sourceType}), generate a QUIZ-ONLY prerequisite check.

Context about what this source covers (derived from roadmap summary): ${prereqContext}

Goal: Assess the learner's current understanding of prerequisites BEFORE they start the source (so we can recommend what to focus on).

Requirements:
- Generate 6 quiz questions (MCQ, 4 options, 1 correct) that test FOUNDATIONAL and NEAR-PREREQUISITE knowledge needed for this source.
- Do NOT test the source's advanced content — test the building blocks (e.g., if source is "React Hooks", test JS closures, functional components, useState basics).
- Each question must have: question, options[4], correctIndex, explanation, concept (skill tag).
- Spread across easy (2), medium (2), hard (2).
- Base on this suggestive diagnostic: after quiz, we will tell learner what to focus.

Return ONLY valid JSON:
{
  "prereqTopic": "string — broader domain",
  "questions": [
    {"id":"p1","question":"...","options":["...","...","...","..."],"correctIndex":0,"explanation":"...","concept":"...","difficulty":"easy|medium|hard"}
  ],
  "instructions": "string — what learner should do (2 sentences)"
}
`.trim();

    const result = await callAI({
      systemPrompt: 'You are a prerequisite assessment designer. Return ONLY valid JSON.',
      userPrompt: prompt,
      jsonMode: true,
      maxTokens: 2048,
      tier: 'fast',
      usage: { userId, route: 'practice/prereq' },
    });
    const data = parseAiJson<{ prereqTopic?: string; instructions?: string; questions?: PrereqQuestionRaw[] }>(result.content) ?? {};
    const questions = (Array.isArray(data.questions) ? data.questions : []).map((q, i) => ({
      id: typeof q.id === 'string' ? q.id : `p${i + 1}`,
      question: typeof q.question === 'string' ? q.question : '',
      options: (Array.isArray(q.options) ? q.options : []).filter((o): o is string => typeof o === 'string').slice(0, 4),
      correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : -1,
      explanation: typeof q.explanation === 'string' ? q.explanation : '',
      concept: typeof q.concept === 'string' && q.concept ? q.concept : 'Prerequisite',
      difficulty: typeof q.difficulty === 'string' ? q.difficulty : (i < 2 ? 'easy' : i < 4 ? 'medium' : 'hard'),
    })).filter(q => q.question && q.options.length === 4 && q.correctIndex >= 0 && q.correctIndex < 4);

    if (questions.length === 0) {
      return NextResponse.json({ error: 'Failed prereq practice' }, { status: 502 });
    }

    return NextResponse.json({
      mode: 'quiz',
      prereqTopic: data.prereqTopic || source.title,
      questions,
      instructions: data.instructions || 'Answer without external help to get a true diagnostic.',
    });
  } catch (e) {
    console.error('[practice/prereq] error', e);
    const { response, status } = formatAIErrorResponse(e, 'Failed prereq practice');
    return NextResponse.json(response, { status });
  }
}
