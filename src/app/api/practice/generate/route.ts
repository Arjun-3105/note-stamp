import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { callAI, formatAIErrorResponse } from '@/lib/ai';
import { parseAiJson } from '@/lib/json';
import { z } from 'zod';
import { verifySourceAccess } from '@/lib/auth/workspace';
import { guardAI } from '@/lib/ai-guard';
import { listNotesBySource } from '@/lib/db/notes';
import { getSourceChunks, formatChunkLabel } from '@/lib/source-chunks';
import { getLocalTranscript } from '@/lib/local-db';

/**
 * POST /api/practice/generate
 * Generates a practice question either from current chunk or from chunks covered till now.
 *
 * Body:
 *  - sourceId: string
 *  - mode: 'current' | 'covered' | 'entire'  (default covered)
 *  - chunkIndex?: number  (when mode=current)
 *  - completedChunkIndexes?: number[] (when mode=covered -> sample from these; if not supplied, uses first N chunks)
 *  - difficulty?: 'easy'|'medium'|'hard'
 *  - includeNotes?: boolean
 */
export const maxDuration = 60;

const BodySchema = z.object({
  sourceId: z.string().uuid(),
  mode: z.enum(['current', 'covered', 'entire']).optional(),
  chunkIndex: z.number().int().min(0).optional(),
  completedChunkIndexes: z.array(z.number().int().min(0)).max(2000).optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  includeNotes: z.boolean().optional(),
});

/** Evenly spaced picks so 'entire' covers the whole source, not just its opening. */
function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(items[Math.floor((i * items.length) / n)]);
  return out;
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

    const chunks = await getSourceChunks(body.sourceId);
    const transcript = await getLocalTranscript(body.sourceId);

    let selectedChunks: typeof chunks = [];
    let scopeLabel = '';

    if (body.mode === 'current' && typeof body.chunkIndex === 'number' && chunks.length > 0) {
      const c = chunks.find(x => x.chunkIndex === body.chunkIndex) ?? chunks[body.chunkIndex];
      if (c) selectedChunks = [c];
      scopeLabel = `current chunk ${body.chunkIndex}`;
    } else if (body.mode === 'entire') {
      selectedChunks = spread(chunks, 12);
      scopeLabel = 'entire source';
    } else {
      // covered till now
      const idxs = new Set(body.completedChunkIndexes && body.completedChunkIndexes.length > 0
        ? body.completedChunkIndexes
        : chunks.slice(0, Math.min(chunks.length, 6)).map(c => c.chunkIndex));
      // Favour the most recently covered passages, but keep a spread of earlier ones.
      const covered = chunks.filter(c => idxs.has(c.chunkIndex));
      selectedChunks = covered.length > 12 ? [...spread(covered.slice(0, -4), 8), ...covered.slice(-4)] : covered;
      if (selectedChunks.length === 0 && chunks.length > 0) selectedChunks = chunks.slice(0, 3);
      scopeLabel = `passages covered so far (${covered.length || selectedChunks.length})`;
    }

    let context = '';
    let labels: string[] = [];
    if (selectedChunks.length > 0) {
      context = selectedChunks.map(c => `[${formatChunkLabel(c)}]\n${c.text}`).join('\n\n---\n\n').slice(0, 9000);
      labels = selectedChunks.map(c => formatChunkLabel(c));
    } else if (transcript) {
      context = transcript.slice(0, 9000);
      labels = ['Transcript'];
    } else {
      return NextResponse.json({ error: 'No content for practice' }, { status: 404 });
    }

    const guard = await guardAI(userId, 'generation');
    if (!guard.ok) return guard.response;

    let notesCtx = '';
    if (body.includeNotes !== false) {
      try {
        const notes = await listNotesBySource(body.sourceId);
        if (notes.length > 0) {
          const n = notes.map(x => x.content.replace(/<[^>]*>/g, ' ').slice(0, 2000)).join('\n---\n').slice(0, 3000);
          if (n.trim().length > 20) notesCtx = `\n\nUSER NOTES:\n${n}`;
        }
      } catch {}
    }

    const difficulty = body.difficulty || 'medium';

    const prompt = `
You are a practice tutor that generates ONE high-quality practice question at a time — with step-wise marking and suggestive teaching (like a maths simulator).

Source: "${source.title}" (${source.sourceType}) — scope: ${scopeLabel}
Chunk labels: ${labels.join(' | ')}

Context for this practice question (${context.length} chars):
${context}${notesCtx}

===== REQUIREMENTS =====
- Generate exactly 1 question appropriate for difficulty "${difficulty}".
- Question may be MCQ (4 options), short-answer, or numeric/calculation — choose the best format for the chunk.
- Provide:
  - "question": string
  - "type": "mcq" | "short" | "numeric" | "code"
  - "options"?: string[4] (if mcq)
  - "correctIndex"?: number (if mcq)
  - "expectedAnswer": string (canonical answer, or numeric value with tolerance)
  - "tolerance"?: number (for numeric)
  - "difficulty": string
  - "concept": string
  - "chunkLabel": string (one of the labels above)
  - "steps": array of { title, instruction, hint } — 2-4 suggested teaching steps to solve (scaffolding, not full answer)
  - "markingRubric": array of { criterion, marks, whatToCheck } — total 10 marks, split across steps
  - "hints": string[] — 2-3 progressive hints (nudge → stronger hint)
  - "workedSolution": string — full solution shown after attempt
  - "commonMistakes": string[] — 2-3 typical errors
  - "nextSuggestion": string — what to do after mastering this

Keep question grounded in the provided context. Do not invent facts outside it.
Return ONLY valid JSON:
{
  "question": "...",
  "type": "mcq|short|numeric|code",
  "options": ["..."],
  "correctIndex": 0,
  "expectedAnswer": "...",
  "difficulty": "easy|medium|hard",
  "concept": "...",
  "chunkLabel": "...",
  "steps": [{"title":"Step 1: ...","instruction":"...","hint":"..."}],
  "markingRubric": [{"criterion":"...","marks":3,"whatToCheck":"..."}],
  "hints": ["hint1","hint2"],
  "workedSolution": "...",
  "commonMistakes": ["..."],
  "nextSuggestion": "..."
}
`.trim();

    const result = await callAI({
      systemPrompt: 'You are a supportive practice tutor with step-wise marking and suggestive teaching. Return ONLY valid JSON.',
      userPrompt: prompt,
      jsonMode: true,
      maxTokens: 2048,
      tier: 'fast',
      usage: { userId, route: 'practice/generate' },
    });

    const data = parseAiJson<Record<string, unknown>>(result.content);
    if (!data || typeof data.question !== 'string' || !data.question.trim()) {
      return NextResponse.json({ error: 'Failed to generate practice' }, { status: 502 });
    }

    // Citation must name a passage that was actually shown to the model.
    if (typeof data.chunkLabel !== 'string' || !labels.includes(data.chunkLabel)) data.chunkLabel = labels[0];
    const matched = selectedChunks.find(c => formatChunkLabel(c) === data.chunkLabel);
    if (matched) data.chunkIndex = matched.chunkIndex;
    if (data.type === 'mcq') {
      const options = Array.isArray(data.options) ? data.options.filter(o => typeof o === 'string').slice(0, 4) : [];
      if (options.length < 2) data.type = 'short';
      else {
        data.options = options;
        const ci = typeof data.correctIndex === 'number' ? data.correctIndex : -1;
        if (ci < 0 || ci >= options.length) data.type = 'short';
      }
    }

    return NextResponse.json({ sourceId: body.sourceId, scopeLabel, chunkLabels: labels, practice: data });
  } catch (e) {
    console.error('[practice/generate] error', e);
    const { response, status } = formatAIErrorResponse(e, 'Failed to generate practice');
    return NextResponse.json(response, { status });
  }
}
