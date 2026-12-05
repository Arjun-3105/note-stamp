/**
 * Builds the grounded context the tutor answers from:
 *   - numbered SOURCE PASSAGES from hybrid retrieval (the citation targets),
 *   - a compact study-guide map of the source,
 *   - the learner's own notes,
 *   - a LEARNER MODEL (quiz mistakes, flashcard lapses, mastery, progress).
 * Every block is size-capped so the prompt stays bounded.
 */
import { searchChunks } from '@/lib/retrieval';
import { formatTimestamp } from '@/lib/source-chunks';
import { noteToPlainText, numberPassages } from './passages';
import { getArtifact } from '@/lib/storage/source-store';
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import type { Source } from '@/lib/db/sources';
import type { ChatCitation, ContextType } from '@/lib/db/chat-sessions';
import type { StudyGuide } from '@/lib/ingestion/study-guide';

export interface TutorContext {
  type: ContextType;
  title: string;
  /** Text block appended to the system prompt. */
  content: string;
  /** Numbered passages the answer may cite. */
  citations: ChatCitation[];
  sourceIds: string[];
}

export interface BuildContextOptions {
  contextType: ContextType;
  contextId: string;
  userId: string;
  /** Standalone search query (already rewritten from the conversation). */
  query: string;
  passageLimit?: number;
  passageChars?: number;
}

const MAX_WORKSPACE_SOURCES = 25;
const NOTES_CHARS = 3000;

/* ─── helpers ───────────────────────────────────────────────────────── */

export { noteToPlainText, numberPassages };

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return (value as T) ?? fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function guideBlock(guide: StudyGuide | null, title: string): string {
  if (!guide) return '';
  const sections = guide.sections
    .slice(0, 14)
    .map((s, i) => {
      const where =
        s.startSeconds !== undefined ? ` (${formatTimestamp(s.startSeconds)})` : s.pageStart ? ` (p.${s.pageStart})` : '';
      return `${i + 1}. ${s.title}${where}`;
    })
    .join('\n');
  return [
    `STUDY GUIDE for "${title}" (overview of the whole source; do not cite it, cite passages):`,
    guide.overview,
    guide.keyTopics.length ? `Key topics: ${guide.keyTopics.join('; ')}` : '',
    sections ? `Sections:\n${sections}` : '',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 3500);
}

async function notesBlock(sourceId: string): Promise<string> {
  try {
    const { listNotesBySource } = await import('@/lib/db/notes');
    const notes = await listNotesBySource(sourceId);
    const text = notes.map(n => noteToPlainText(n.content)).filter(Boolean).join('\n---\n');
    if (text.length < 20) return '';
    return `LEARNER'S NOTES (their own words; may contain mistakes to gently correct):\n${text.slice(0, NOTES_CHARS)}`;
  } catch {
    return '';
  }
}

/** What we know about this learner on this source. Every query is best-effort. */
export async function buildLearnerModel(userId: string, source: Pick<Source, '$id' | 'workspaceId'>): Promise<string> {
  const lines: string[] = [];

  const [attempts, lapses, progress, mastery] = await Promise.all([
    supabaseServer
      .from(TABLES.QUIZ_ATTEMPTS)
      .select('questions, answers, score, takenAt')
      .eq('userId', userId)
      .eq('sourceId', source.$id)
      .order('takenAt', { ascending: false })
      .limit(3)
      .then(r => r.data ?? [], () => []),
    supabaseServer
      .from(TABLES.REVIEW_CARDS)
      .select('front, lapses')
      .eq('userId', userId)
      .eq('sourceId', source.$id)
      .gt('lapses', 0)
      .order('lapses', { ascending: false })
      .limit(5)
      .then(r => r.data ?? [], () => []),
    import('@/lib/progress').then(m => m.getProgress(userId, source.$id)).catch(() => null),
    supabaseServer
      .from(TABLES.CONCEPT_MASTERY)
      .select('conceptId, masteryScore')
      .eq('studentId', userId)
      .eq('workspaceId', source.workspaceId)
      .limit(40)
      .then(r => r.data ?? [], () => []),
  ]);

  if (attempts.length) {
    const scores = attempts.map(a => `${a.score}%`).join(', ');
    const missed = new Map<string, number>();
    for (const attempt of attempts) {
      const questions = parseJson<Array<{ question?: string; concept?: string; correctIndex?: number }>>(attempt.questions, []);
      const answers = parseJson<number[]>(attempt.answers, []);
      questions.forEach((q, i) => {
        if (typeof q.correctIndex !== 'number' || answers[i] === q.correctIndex) return;
        const key = (q.concept || q.question || '').toString().slice(0, 120);
        if (key) missed.set(key, (missed.get(key) ?? 0) + 1);
      });
    }
    lines.push(`Recent quiz scores on this source (newest first): ${scores}.`);
    if (missed.size) {
      const top = [...missed.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k);
      lines.push(`Concepts they got wrong: ${top.join('; ')}.`);
    }
  }

  if (lapses.length) {
    lines.push(
      `Flashcards they keep forgetting: ${lapses.map(l => `"${String(l.front).slice(0, 90)}" (${l.lapses}×)`).join('; ')}.`
    );
  }

  const readable = mastery.filter(m => m.conceptId === source.$id || !/^[0-9a-f-]{36}$/i.test(String(m.conceptId)));
  if (readable.length) {
    const fmt = (m: { conceptId: string; masteryScore: number }) =>
      `${m.conceptId === source.$id ? 'this source overall' : m.conceptId} ${Math.round(m.masteryScore * 100)}%`;
    lines.push(`Mastery estimates: ${readable.slice(0, 10).map(fmt).join(', ')}.`);
  }

  if (progress && (progress.completedChunks.length || progress.totalChunks)) {
    lines.push(
      `Reading progress: ${progress.completedChunks.length}${progress.totalChunks ? `/${progress.totalChunks}` : ''} passages marked done.`
    );
  }

  return lines.length
    ? `LEARNER MODEL:\n- ${lines.join('\n- ')}`
    : 'LEARNER MODEL: no quiz, flashcard or mastery data yet. Gauge their level from the conversation.';
}

/* ─── context builders ──────────────────────────────────────────────── */

async function sourceContext(opts: BuildContextOptions): Promise<TutorContext> {
  const { getSource } = await import('@/lib/db/sources');
  const source = await getSource(opts.contextId);
  if (!source) throw new Error('Source not found');

  const [hits, guide, notes, learner] = await Promise.all([
    searchChunks({
      sourceIds: [source.$id],
      query: opts.query,
      limit: opts.passageLimit ?? 8,
      maxChars: opts.passageChars ?? 18_000,
    }),
    getArtifact<StudyGuide>(source.$id, 'study_guide').catch(() => null),
    notesBlock(source.$id),
    buildLearnerModel(opts.userId, source),
  ]);

  const passages = numberPassages(hits, new Map([[source.$id, source.title]]), false);
  const header = `MATERIAL: "${source.title}" (${source.sourceType}${source.url ? `, ${source.url}` : ''})`;
  // `metadata` is stored as a JSON string (TEXT column); tolerate an object too.
  let meta: Record<string, unknown> = {};
  try {
    const raw = source.metadata as unknown;
    meta = typeof raw === 'string' ? JSON.parse(raw || '{}') : ((raw as Record<string, unknown>) ?? {});
  } catch {}
  const totalWords = Number(meta.wordCount) || 0;
  const shownWords = hits.reduce((n, h) => n + h.chunk.wordCount, 0);
  // Long sources never fit in context. Say so, so the tutor is honest about
  // what it can see instead of pretending to have read everything at once.
  const scope =
    totalWords > shownWords * 1.5
      ? `SCOPE: This ${source.sourceType === 'youtube' ? 'video' : 'source'} is long (about ${totalWords.toLocaleString('en-US')} words); ` +
        `you see the ${hits.length} passages most relevant to this question (about ${shownWords.toLocaleString('en-US')} words) and the study guide. ` +
        'If the learner asks you to cover everything at once (full summary, every detail), explain briefly that it is too long to go through in one answer, ' +
        'give the study-guide overview, and offer to go section by section. Never claim content you cannot see.'
      : '';
  return {
    type: 'source',
    title: source.title,
    content: [header, scope, guideBlock(guide, source.title), passages.content, notes, learner].filter(Boolean).join('\n\n'),
    citations: passages.citations,
    sourceIds: [source.$id],
  };
}

async function readySources(workspaceId: string): Promise<Source[]> {
  const { listSourcesByWorkspace } = await import('@/lib/db/sources');
  const sources = await listSourcesByWorkspace(workspaceId);
  return sources.filter(s => s.status === 'ready').slice(0, MAX_WORKSPACE_SOURCES);
}

async function workspaceContext(opts: BuildContextOptions): Promise<TutorContext> {
  const { getWorkspace } = await import('@/lib/db/workspaces');
  const workspace = await getWorkspace(opts.contextId);
  if (!workspace) throw new Error('Workspace not found');
  const sources = await readySources(workspace.$id);
  const titles = new Map(sources.map(s => [s.$id, s.title]));

  const hits = sources.length
    ? await searchChunks({
        sourceIds: sources.map(s => s.$id),
        query: opts.query,
        limit: opts.passageLimit ?? 10,
        maxChars: opts.passageChars ?? 20_000,
      })
    : [];
  const passages = numberPassages(hits, titles, true);
  const list = sources.map(s => `- "${s.title}" (${s.sourceType})`).join('\n');

  return {
    type: 'workspace',
    title: workspace.title,
    content: [
      `NOTEBOOK: "${workspace.title}" with ${sources.length} source(s):\n${list || '- (no ready sources yet)'}`,
      'When passages come from different sources, say which source each point comes from, and compare them when that helps.',
      passages.content,
    ].join('\n\n'),
    citations: passages.citations,
    sourceIds: sources.map(s => s.$id),
  };
}

async function roadmapContext(opts: BuildContextOptions): Promise<TutorContext> {
  const { getWorkspace } = await import('@/lib/db/workspaces');
  const workspace = await getWorkspace(opts.contextId);
  if (!workspace) throw new Error('Workspace not found');
  const sources = await readySources(workspace.$id);
  const { listProgressByWorkspace } = await import('@/lib/progress');
  const progress = await listProgressByWorkspace(opts.userId, workspace.$id).catch(() => []);
  const progressBySource = new Map(progress.map(p => [p.sourceId, p]));

  const guides = await Promise.all(
    sources.slice(0, 8).map(s => getArtifact<StudyGuide>(s.$id, 'study_guide').catch(() => null))
  );
  const lines = sources.slice(0, 8).map((s, i) => {
    const p = progressBySource.get(s.$id);
    const done = p ? `${p.completedChunks.length}${p.totalChunks ? `/${p.totalChunks}` : ''} passages done` : 'not started';
    const g = guides[i];
    const secs = g?.sections.slice(0, 8).map(x => x.title).join('; ');
    return `- "${s.title}" (${s.sourceType}): ${done}${secs ? `. Sections: ${secs}` : ''}`;
  });

  const ws = await workspaceContext({ ...opts, passageLimit: 6, passageChars: 10_000 });
  return {
    type: 'roadmap',
    title: workspace.title,
    content: [`LEARNING PATH for "${workspace.title}":\n${lines.join('\n') || '- no sources yet'}`, ws.content].join('\n\n'),
    citations: ws.citations,
    sourceIds: ws.sourceIds,
  };
}

async function quizContext(opts: BuildContextOptions): Promise<TutorContext> {
  const { data: attempt } = await supabaseServer
    .from(TABLES.QUIZ_ATTEMPTS)
    .select('*')
    .eq('id', opts.contextId)
    .maybeSingle();
  if (!attempt) throw new Error('Quiz attempt not found');

  const questions = parseJson<Array<{ question: string; options?: string[]; correctIndex?: number; explanation?: string }>>(
    attempt.questions,
    []
  );
  const answers = parseJson<number[]>(attempt.answers, []);
  const review = questions
    .map((q, i) => {
      const opts2 = q.options ?? [];
      const theirs = answers[i];
      return [
        `Q${i + 1}: ${q.question}`,
        opts2.length ? `Options: ${opts2.map((o, j) => `${String.fromCharCode(65 + j)}) ${o}`).join(' | ')}` : '',
        `Learner answered: ${typeof theirs === 'number' && theirs >= 0 ? String.fromCharCode(65 + theirs) : 'no answer'}`,
        typeof q.correctIndex === 'number' ? `Correct: ${String.fromCharCode(65 + q.correctIndex)}` : '',
        q.explanation ? `Explanation: ${q.explanation}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n')
    .slice(0, 9000);

  let passages = { content: '', citations: [] as ChatCitation[] };
  let sourceTitle = 'this source';
  if (attempt.sourceId) {
    const { getSource } = await import('@/lib/db/sources');
    const source = await getSource(attempt.sourceId);
    if (source) {
      sourceTitle = source.title;
      const hits = await searchChunks({ sourceIds: [source.$id], query: opts.query, limit: 6, maxChars: 12_000 });
      passages = numberPassages(hits, new Map([[source.$id, source.title]]), false);
    }
  }

  return {
    type: 'quiz',
    title: `Quiz review (${attempt.score}%)`,
    content: [
      `SUBMITTED QUIZ on "${sourceTitle}": score ${attempt.score}%, ${attempt.passed ? 'passed' : 'not passed'}.\n${review}`,
      passages.content,
    ]
      .filter(Boolean)
      .join('\n\n'),
    citations: passages.citations,
    sourceIds: attempt.sourceId ? [attempt.sourceId] : [],
  };
}

export async function buildTutorContext(opts: BuildContextOptions): Promise<TutorContext> {
  switch (opts.contextType) {
    case 'source':
      return sourceContext(opts);
    case 'workspace':
      return workspaceContext(opts);
    case 'roadmap':
      return roadmapContext(opts);
    case 'quiz':
      return quizContext(opts);
    default:
      throw new Error('Unsupported assistant context');
  }
}
