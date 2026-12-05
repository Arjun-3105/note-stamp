/**
 * Grounded flashcard generation.
 *
 *   chunks ─► reading-order groups (whole source, ≤ 6 groups)
 *          ─► one generation call per group (concurrency 3); every card must
 *             cite the chunk it came from
 *          ─► dedupe by card key
 *          ─► ONE batched verification call against the cited passages;
 *             unsupported cards are dropped, partly-supported answers fixed
 *
 * Citations are real: a card's chunkIndex must be one of the passages shown
 * to the model, and page / timestamp are read from that chunk.
 */
import { callAI } from '@/lib/ai';
import { parseAiJson } from '@/lib/json';
import { formatChunkLabel, formatTimestamp, type SourceChunk } from '@/lib/source-chunks';
import { cardKeyFor } from '@/lib/srs/fsrs';
import { isCloze, stripCloze } from '@/lib/srs/cloze';
import type { Flashcard } from '@/lib/db/flashcards';

export const SINGLE_PASS_CHARS = 30_000;
export const GROUP_CHAR_BUDGET = 24_000;
export const MAX_GROUPS = 6;
const VERIFY_PASSAGE_CHARS = 1_800;
const VERIFY_TOTAL_CHARS = 60_000;

export interface GeneratedCard {
  key: string;
  type: 'basic' | 'cloze';
  front: string;
  back: string;
  concept?: string;
  explanation?: string;
  chunkIndex: number;
}

/** Split chunks, in reading order, into at most `maxGroups` groups of similar size. */
export function groupChunksForCoverage(chunks: SourceChunk[], maxGroups = MAX_GROUPS): SourceChunk[][] {
  if (chunks.length === 0) return [];
  const total = chunks.reduce((n, c) => n + c.text.length, 0);
  if (total <= SINGLE_PASS_CHARS) return [chunks];

  const groupCount = Math.min(maxGroups, Math.ceil(total / GROUP_CHAR_BUDGET), chunks.length);
  const target = total / groupCount;
  const groups: SourceChunk[][] = [];
  let current: SourceChunk[] = [];
  let size = 0;
  for (const chunk of chunks) {
    if (size >= target && current.length > 0 && groups.length < groupCount - 1) {
      groups.push(current);
      current = [];
      size = 0;
    }
    current.push(chunk);
    size += chunk.text.length;
  }
  if (current.length) groups.push(current);
  return groups;
}

/**
 * Fit a group into the prompt budget by keeping evenly spaced whole chunks
 * (a card must be able to cite a complete passage).
 */
export function sampleGroup(group: SourceChunk[], budget = GROUP_CHAR_BUDGET): SourceChunk[] {
  const total = group.reduce((n, c) => n + c.text.length, 0);
  if (total <= budget) return group;
  const avg = total / group.length;
  const keep = Math.max(1, Math.floor(budget / avg));
  const stride = group.length / keep;
  const picked: SourceChunk[] = [];
  for (let i = 0; i < keep; i += 1) picked.push(group[Math.min(group.length - 1, Math.floor(i * stride))]);
  let used = 0;
  return picked.filter(c => {
    if (used + c.text.length > budget && used > 0) return false;
    used += c.text.length;
    return true;
  });
}

export function cardTarget(totalChars: number, groups: number, scope: 'entire' | 'chunk'): number {
  if (scope === 'chunk') return 5;
  if (groups > 1) return Math.min(36, groups * 6);
  if (totalChars < 5_000) return 6;
  if (totalChars < 15_000) return 9;
  return 12;
}

function locator(chunk: SourceChunk): string {
  const parts: string[] = [];
  if (chunk.sectionTitle) parts.push(chunk.sectionTitle);
  if (chunk.pageStart) parts.push(`page ${chunk.pageStart}`);
  if (typeof chunk.startSeconds === 'number') parts.push(`at ${formatTimestamp(chunk.startSeconds)}`);
  return parts.join(' · ');
}

function passages(group: SourceChunk[]): string {
  return group
    .map(c => `<passage chunk="${c.chunkIndex}"${locator(c) ? ` loc="${locator(c).replace(/"/g, "'")}"` : ''}>\n${c.text}\n</passage>`)
    .join('\n\n');
}

const SYSTEM = `You write excellent spaced-repetition flashcards from study material, following the "20 rules of formulating knowledge":
- One atomic idea per card. The front is answerable without seeing the back.
- Prefer "why/how/when/what is the difference" over trivia. No yes/no questions.
- Use a cloze card ({{c1::hidden text}}) for definitions, formulas, key terms and lists of up to 3 items; use basic Q/A otherwise.
- Every card must be fully supported by ONE of the given passages, and must cite that passage's chunk number.
- Never invent facts, names or numbers that are not in the passage.
Return only JSON.`;

/** Normalise raw model output into validated cards. Exported for tests. */
export function normaliseCards(raw: unknown, allowedChunks: Set<number>): GeneratedCard[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: GeneratedCard[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    let front = String(r.front ?? '').trim();
    let back = String(r.back ?? '').trim();
    const chunk = Number(r.chunk ?? r.chunkIndex);
    if (!front || !Number.isInteger(chunk) || !allowedChunks.has(chunk)) continue;

    const cloze = isCloze(front) || r.type === 'cloze';
    if (cloze && !isCloze(front)) continue; // claimed cloze without a deletion
    if (!cloze && !back) continue;
    front = front.slice(0, 600);
    back = back.slice(0, 1200);

    const key = cardKeyFor(front);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      type: cloze ? 'cloze' : 'basic',
      front,
      back,
      concept: r.concept ? String(r.concept).slice(0, 120) : undefined,
      explanation: r.explanation ? String(r.explanation).slice(0, 600) : undefined,
      chunkIndex: chunk,
    });
  }
  return out;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    })
  );
  return results;
}

export interface GenerateOptions {
  userId: string;
  title: string;
  chunks: SourceChunk[];
  scope: 'entire' | 'chunk';
  notes?: string;
}

export interface GenerateResult {
  topic: string;
  cards: Flashcard[];
  model: string;
  generated: number;
  dropped: number;
  verified: boolean;
}

export async function generateGroundedFlashcards(options: GenerateOptions): Promise<GenerateResult> {
  const groups = groupChunksForCoverage(options.chunks).map(g => sampleGroup(g));
  const totalChars = options.chunks.reduce((n, c) => n + c.text.length, 0);
  const target = cardTarget(totalChars, groups.length, options.scope);
  const perGroup = Math.max(3, Math.ceil(target / groups.length));
  const notes = options.notes?.trim()
    ? `\n\nLEARNER NOTES (use only to decide what to emphasise; every card must still be grounded in a passage):\n${options.notes.slice(0, 4000)}`
    : '';

  let model = '';
  const results = await mapLimit(groups, 3, async (group, i) => {
    const allowed = new Set(group.map(c => c.chunkIndex));
    const res = await callAI({
      tier: 'fast',
      jsonMode: true,
      maxTokens: 4000,
      temperature: 0.3,
      systemPrompt: SYSTEM,
      userPrompt: `Source: "${options.title}"${groups.length > 1 ? ` (part ${i + 1} of ${groups.length}, in reading order)` : ''}

Write ${perGroup} flashcards covering the most important ideas of these passages, in teaching order (foundations first). Spread them across the passages rather than clustering on one.

Return JSON:
{"topic": "short name of the subject", "cards": [
  {"type": "basic", "front": "question (< 160 chars)", "back": "answer, 1-3 sentences", "chunk": <chunk number of the supporting passage>, "concept": "concept tag", "explanation": "optional one-sentence why-it-matters"},
  {"type": "cloze", "front": "Sentence with {{c1::the key term}} hidden.", "back": "optional extra context", "chunk": <chunk number>, "concept": "concept tag"}
]}${notes}

PASSAGES:
${passages(group)}`,
      usage: { userId: options.userId, route: i === 0 ? 'flashcards' : 'internal/flashcards-map' },
    });
    model = model || res.model;
    const parsed = parseAiJson<{ topic?: string; cards?: unknown }>(res.content);
    return { topic: parsed.topic, cards: normaliseCards(parsed.cards, allowed) };
  });

  // Merge groups in reading order and dedupe.
  const merged: GeneratedCard[] = [];
  const keys = new Set<string>();
  for (const r of results) {
    for (const card of r.cards) {
      if (keys.has(card.key)) continue;
      keys.add(card.key);
      merged.push(card);
    }
  }
  const topic = results.find(r => r.topic)?.topic || options.title;
  const byIndex = new Map(options.chunks.map(c => [c.chunkIndex, c]));

  const { kept, verified } = await verifyCards(merged, byIndex, options.userId);

  const cards: Flashcard[] = kept.map(({ card, confidence }) => {
    const chunk = byIndex.get(card.chunkIndex)!;
    return {
      id: card.key,
      type: card.type,
      front: card.front,
      back: card.back,
      title: card.concept || (card.type === 'cloze' ? stripCloze(card.front).slice(0, 80) : card.front.slice(0, 80)),
      concept: card.concept,
      explanation: card.explanation,
      checkpoint: card.type === 'cloze' ? undefined : card.front,
      chunkIndex: chunk.chunkIndex,
      chunkLabel: formatChunkLabel(chunk),
      pageStart: chunk.pageStart,
      pageEnd: chunk.pageEnd,
      startSeconds: chunk.startSeconds,
      timestamp: chunk.startSeconds,
      confidenceScore: confidence,
      verified,
    };
  });

  return { topic, cards, model, generated: merged.length, dropped: merged.length - cards.length, verified };
}

/**
 * One batched fact-check call. Unsupported cards are dropped; partly
 * supported ones get the corrected answer. If the verifier itself fails the
 * cards are kept but marked unverified, so a flaky provider never loses work.
 */
async function verifyCards(
  cards: GeneratedCard[],
  chunks: Map<number, SourceChunk>,
  userId: string
): Promise<{ kept: Array<{ card: GeneratedCard; confidence?: number }>; verified: boolean }> {
  if (cards.length === 0) return { kept: [], verified: true };

  const cited = [...new Set(cards.map(c => c.chunkIndex))];
  const perPassage = Math.max(400, Math.min(VERIFY_PASSAGE_CHARS, Math.floor(VERIFY_TOTAL_CHARS / cited.length)));
  const passageText = cited
    .map(i => `<passage chunk="${i}">\n${chunks.get(i)!.text.slice(0, perPassage)}\n</passage>`)
    .join('\n\n');
  const cardText = cards
    .map((c, i) =>
      JSON.stringify({
        id: `c${i}`,
        chunk: c.chunkIndex,
        question: c.type === 'cloze' ? `Fill in: ${c.front}` : c.front,
        answer: c.type === 'cloze' ? stripCloze(c.front) + (c.back ? ` (${c.back})` : '') : c.back,
      })
    )
    .join('\n');

  try {
    const res = await callAI({
      tier: 'fast',
      jsonMode: true,
      maxTokens: Math.min(4000, 120 + cards.length * 90),
      temperature: 0,
      systemPrompt:
        'You are a meticulous fact-checker for study flashcards. Judge each card ONLY against its cited passage. Return only JSON.',
      userPrompt: `For each card, decide if its answer is fully supported by the cited passage.
verdict: "supported" (correct and stated or directly implied), "partial" (mostly right but imprecise; give correctedAnswer), or "unsupported" (wrong, or not in the passage).

Return JSON: {"results": [{"id": "c0", "verdict": "supported|partial|unsupported", "correctedAnswer": "only for partial basic cards"}]}

CARDS (one JSON per line):
${cardText}

PASSAGES:
${passageText}`,
      usage: { userId, route: 'internal/flashcards-verify' },
    });
    const parsed = parseAiJson<{ results?: Array<{ id: string; verdict: string; correctedAnswer?: string }> }>(res.content);
    const verdicts = new Map((parsed.results ?? []).map(r => [String(r.id), r]));

    const kept: Array<{ card: GeneratedCard; confidence?: number }> = [];
    cards.forEach((card, i) => {
      const v = verdicts.get(`c${i}`);
      if (!v) {
        kept.push({ card, confidence: undefined });
        return;
      }
      if (v.verdict === 'unsupported') return;
      if (v.verdict === 'partial') {
        const fixed = card.type === 'basic' && v.correctedAnswer?.trim() ? v.correctedAnswer.trim().slice(0, 1200) : card.back;
        kept.push({ card: { ...card, back: fixed }, confidence: 75 });
        return;
      }
      kept.push({ card, confidence: 95 });
    });
    return { kept, verified: true };
  } catch (err) {
    console.warn('[flashcards] verification failed, keeping cards unverified:', err instanceof Error ? err.message : err);
    return { kept: cards.map(card => ({ card, confidence: undefined })), verified: false };
  }
}
