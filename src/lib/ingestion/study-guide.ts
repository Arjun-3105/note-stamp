/**
 * Ingest-time "study guide" for a source: overview, section-by-section
 * summaries, key terms and suggested questions.
 *
 * Long sources are summarised with map-reduce: chunks are grouped in reading
 * order, each group is summarised on the budget tier, then the group
 * summaries are combined. Nothing past a fixed character cut-off is ignored,
 * which is what made the old "covers the entire content" claim false.
 */
import { callAI } from '@/lib/ai';
import { parseAiJson } from '@/lib/json';
import { getSourceChunks, getArtifact, saveArtifact } from '@/lib/storage/source-store';
import { formatChunkLabel, formatTimestamp, type SourceChunk } from '@/lib/source-chunks';
import { supabaseServer, TABLES } from '@/lib/supabase-server';

export interface StudyGuideSection {
  title: string;
  summary: string;
  chunkStart: number;
  chunkEnd: number;
  pageStart?: number;
  startSeconds?: number;
}

export interface StudyGuide {
  overview: string;
  keyTopics: string[];
  keyTerms: Array<{ term: string; definition: string }>;
  sections: StudyGuideSection[];
  suggestedQuestions: string[];
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  estimatedMinutes?: number;
  generatedAt: string;
  model?: string;
}

const SINGLE_PASS_CHARS = 45_000;
const GROUP_CHARS = 18_000;
const MAX_GROUPS = 24;
const CONCURRENCY = 4;

function groupChunks(chunks: SourceChunk[]): SourceChunk[][] {
  const total = chunks.reduce((n, c) => n + c.text.length, 0);
  // Grow the group size for very long sources so the map step stays bounded.
  const target = Math.max(GROUP_CHARS, Math.ceil(total / MAX_GROUPS));
  const groups: SourceChunk[][] = [];
  let current: SourceChunk[] = [];
  let size = 0;
  for (const chunk of chunks) {
    if (size + chunk.text.length > target && current.length > 0) {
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

function locator(chunk: SourceChunk): string {
  if (typeof chunk.startSeconds === 'number') return `at ${formatTimestamp(chunk.startSeconds)}`;
  if (chunk.pageStart) return `page ${chunk.pageStart}`;
  return `chunk ${chunk.chunkIndex + 1}`;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function summariseGroup(group: SourceChunk[], title: string, userId?: string): Promise<StudyGuideSection> {
  const text = group.map(c => `[${formatChunkLabel(c)}]\n${c.text}`).join('\n\n');
  const result = await callAI({
    tier: 'budget',
    jsonMode: true,
    maxTokens: 700,
    temperature: 0.2,
    systemPrompt: 'You summarise study material faithfully. Use only the given text. Return only JSON.',
    userPrompt: `This is one consecutive part of "${title}" (${locator(group[0])} to ${locator(group[group.length - 1])}).

Return JSON: {"title": "short descriptive heading for this part", "summary": "3-5 sentences covering every important idea, definition and result in this part"}

TEXT:
${text}`,
    usage: userId ? { userId, route: 'ingest/study-guide/map' } : undefined,
  });
  const parsed = parseAiJson<{ title?: string; summary?: string }>(result.content);
  const first = group[0];
  return {
    title: (parsed.title || first.sectionTitle || `Part ${first.chunkIndex + 1}`).slice(0, 140),
    summary: (parsed.summary || '').slice(0, 1200),
    chunkStart: first.chunkIndex,
    chunkEnd: group[group.length - 1].chunkIndex,
    pageStart: first.pageStart,
    startSeconds: first.startSeconds,
  };
}

export async function generateStudyGuide(
  sourceId: string,
  options: { userId?: string; title: string; sourceType: string; force?: boolean }
): Promise<StudyGuide | null> {
  if (!options.force) {
    const cached = await getArtifact<StudyGuide>(sourceId, 'study_guide');
    if (cached) return cached;
  }

  const chunks = await getSourceChunks(sourceId);
  if (chunks.length === 0) return null;
  const totalChars = chunks.reduce((n, c) => n + c.text.length, 0);

  // Map step (skipped for short sources).
  let sections: StudyGuideSection[] = [];
  let reduceInput: string;
  if (totalChars <= SINGLE_PASS_CHARS) {
    reduceInput = chunks.map(c => `[${formatChunkLabel(c)}]\n${c.text}`).join('\n\n');
  } else {
    sections = await mapLimit(groupChunks(chunks), CONCURRENCY, g => summariseGroup(g, options.title, options.userId));
    reduceInput = sections
      .map((s, i) => `Part ${i + 1} — ${s.title} (${s.startSeconds !== undefined ? formatTimestamp(s.startSeconds) : s.pageStart ? `page ${s.pageStart}` : `chunk ${s.chunkStart + 1}`}):\n${s.summary}`)
      .join('\n\n');
  }

  const result = await callAI({
    tier: 'fast',
    jsonMode: true,
    maxTokens: 2500,
    temperature: 0.3,
    systemPrompt: 'You are an expert teacher writing a study guide. Use only the provided material. Return only JSON.',
    userPrompt: `Write a study guide for "${options.title}" (${options.sourceType}).

Return JSON:
{
  "overview": "4-6 sentence overview of what the learner will understand after studying this",
  "keyTopics": ["5-10 main topics, in teaching order"],
  "keyTerms": [{"term": "...", "definition": "one precise sentence"}],
  ${sections.length ? '' : '"sections": [{"title": "...", "summary": "2-4 sentences", "chunkStart": 0, "chunkEnd": 0}],\n  '}"suggestedQuestions": ["5 questions a curious learner would ask, answerable from the material"],
  "difficulty": "beginner|intermediate|advanced",
  "estimatedMinutes": 0
}
${sections.length ? '' : 'For sections, use the Chunk numbers in the labels (1-based in labels; return 0-based chunkStart/chunkEnd). Cover the whole text in order.'}
Up to 12 key terms. estimatedMinutes = realistic focused study time.

MATERIAL:
${reduceInput.slice(0, 120_000)}`,
    usage: options.userId ? { userId: options.userId, route: 'ingest/study-guide/reduce' } : undefined,
  });

  const parsed = parseAiJson<Partial<StudyGuide>>(result.content);
  if (!sections.length && Array.isArray(parsed.sections)) {
    sections = parsed.sections
      .filter(s => s && s.title)
      .map(s => {
        const start = chunks[Math.max(0, Math.min(chunks.length - 1, Number(s.chunkStart) || 0))];
        return {
          title: String(s.title).slice(0, 140),
          summary: String(s.summary || '').slice(0, 1200),
          chunkStart: start.chunkIndex,
          chunkEnd: Math.max(start.chunkIndex, Math.min(chunks.length - 1, Number(s.chunkEnd) || start.chunkIndex)),
          pageStart: start.pageStart,
          startSeconds: start.startSeconds,
        };
      });
  }

  const guide: StudyGuide = {
    overview: String(parsed.overview || '').slice(0, 2000),
    keyTopics: (parsed.keyTopics || []).map(String).slice(0, 12),
    keyTerms: (parsed.keyTerms || [])
      .filter(t => t && t.term)
      .map(t => ({ term: String(t.term).slice(0, 120), definition: String(t.definition || '').slice(0, 400) }))
      .slice(0, 12),
    sections,
    suggestedQuestions: (parsed.suggestedQuestions || []).map(String).slice(0, 6),
    difficulty: parsed.difficulty,
    estimatedMinutes: typeof parsed.estimatedMinutes === 'number' ? parsed.estimatedMinutes : undefined,
    generatedAt: new Date().toISOString(),
    model: result.model,
  };

  await saveArtifact(sourceId, 'study_guide', guide, { model: result.model });

  // Keep the legacy metadata.summary field populated for older readers.
  const { data: row } = await supabaseServer.from(TABLES.SOURCES).select('metadata').eq('id', sourceId).maybeSingle();
  let metadata: Record<string, unknown> = {};
  try {
    metadata = JSON.parse(row?.metadata || '{}');
  } catch {}
  metadata.summary = { summary: guide.overview, keyTopics: guide.keyTopics, importantDefinitions: guide.keyTerms };
  await supabaseServer.from(TABLES.SOURCES).update({ metadata: JSON.stringify(metadata) }).eq('id', sourceId);

  return guide;
}
