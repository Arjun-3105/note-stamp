import type { TextSection } from '@/lib/ingestion/structured-text';

export interface SourceChunk {
  id: string;
  sourceId: string;
  chunkIndex: number;
  text: string;
  wordCount: number;
  pageStart?: number;
  pageEnd?: number;
  sectionTitle?: string;
  headingPath?: string[];
  /** Video sources: where this chunk starts and ends in the media. */
  startSeconds?: number;
  endSeconds?: number;
}

export interface ChunkSourcePage {
  pageNumber: number;
  text: string;
}

import { blockToUnits, countWords, packUnits, splitBlocks, type PackUnit, type PackedChunk } from '@/lib/ingestion/chunker';

// Sizes are in words (~1.3 tokens each). ~400 words keeps a passage on one
// idea, which embeds and cites better than 750-word slabs.
const DEFAULT_WORDS_PER_CHUNK = 400;
const DEFAULT_OVERLAP_WORDS = 60;
const URL_WORDS_PER_CHUNK = 380;
const VIDEO_WORDS_PER_CHUNK = 320;
const VIDEO_OVERLAP_WORDS = 40;

function wordsOf(text: string): string[] {
  return text.split(/\s+/).map(w => w.trim()).filter(Boolean);
}

function estimatePageForWord(wordIndex: number, totalWords: number, pageCount?: number): number | undefined {
  if (!pageCount || pageCount <= 0 || totalWords <= 0) return undefined;
  const page = Math.floor((wordIndex / totalWords) * pageCount) + 1;
  return Math.max(1, Math.min(page, pageCount));
}

function reindexChunks(sourceId: string, chunks: SourceChunk[]): SourceChunk[] {
  return chunks.map((chunk, index) => ({
    ...chunk,
    id: `${sourceId}:${index}`,
    chunkIndex: index,
  }));
}

/** Units for a run of text, with word offsets for page estimates. */
function textToUnits(text: string, target: number, base: Omit<PackUnit, 'text' | 'words'> = {}, offsetStart = 0): PackUnit[] {
  const units: PackUnit[] = [];
  let offset = offsetStart;
  splitBlocks(text).forEach((block, i) => {
    for (const unit of blockToUnits(block, target, { ...base, boundary: i === 0 ? base.boundary : false })) {
      units.push({ ...unit, offset });
      offset += unit.words;
    }
  });
  return units;
}

function toSourceChunks(sourceId: string, packed: PackedChunk[], meta: (chunk: PackedChunk) => Partial<SourceChunk>): SourceChunk[] {
  return reindexChunks(
    sourceId,
    packed.map((chunk, index) => ({
      id: `${sourceId}:${index}`,
      sourceId,
      chunkIndex: index,
      text: chunk.text,
      wordCount: chunk.words,
      ...meta(chunk),
    }))
  );
}

/**
 * Chunk one run of text. Paragraphs, code blocks and tables keep their line
 * structure; prose is split on sentences. See src/lib/ingestion/chunker.ts.
 */
export function chunkTextByWords(
  sourceId: string,
  text: string,
  options: {
    wordsPerChunk?: number;
    overlapWords?: number;
    pageCount?: number;
    sectionTitle?: string;
    headingPath?: string[];
  } = {}
): SourceChunk[] {
  const target = options.wordsPerChunk ?? DEFAULT_WORDS_PER_CHUNK;
  const overlap = Math.min(options.overlapWords ?? DEFAULT_OVERLAP_WORDS, Math.floor(target / 3));
  const units = textToUnits(text, target);
  const total = countWords(text);
  const packed = packUnits(units, { target, overlap });
  return toSourceChunks(sourceId, packed, chunk => {
    const first = chunk.units[0];
    const last = chunk.units[chunk.units.length - 1];
    return {
      pageStart: estimatePageForWord(first?.offset ?? 0, total, options.pageCount),
      pageEnd: estimatePageForWord((last?.offset ?? 0) + (last?.words ?? 0), total, options.pageCount),
      sectionTitle: options.sectionTitle,
      headingPath: options.headingPath,
    };
  });
}

/**
 * Chunk heading-structured text (articles, markdown, pasted notes). A new
 * section starts a new chunk once the current one has enough text; small
 * sections are merged with their neighbours and keep their heading inline.
 */
export function chunkSections(
  sourceId: string,
  sections: TextSection[],
  options: {
    wordsPerChunk?: number;
    overlapWords?: number;
    documentTitle?: string;
  } = {}
): SourceChunk[] {
  const target = options.wordsPerChunk ?? URL_WORDS_PER_CHUNK;
  const overlap = Math.min(options.overlapWords ?? DEFAULT_OVERLAP_WORDS, Math.floor(target / 3));
  const units: PackUnit[] = [];
  sections.forEach((section, index) => {
    if (!section.text.trim()) return;
    const heading = section.heading?.trim();
    const showHeading = heading && heading !== options.documentTitle;
    if (showHeading) {
      units.push({ text: `## ${heading}`, words: countWords(heading), section: index, boundary: true, keepWithNext: true });
    }
    units.push(...textToUnits(section.text, target, { section: index, boundary: !showHeading }));
  });

  const packed = packUnits(units, { target, overlap });
  return toSourceChunks(sourceId, packed, chunk => {
    // Label the chunk with the first section that contributes real text.
    const first = chunk.units.find(u => !u.text.startsWith('## ')) ?? chunk.units[0];
    const section = first?.section !== undefined ? sections[first.section] : undefined;
    return {
      sectionTitle: section?.heading ?? options.documentTitle,
      headingPath: section?.headingPath,
    };
  });
}

/** Undo PDF line wrapping inside a paragraph (keeps code-like lines intact). */
function unwrapPdfParagraph(paragraph: string): string {
  const lines = paragraph.split('\n');
  const codeLike = lines.filter(l => /^\s{2,}\S|[{};]\s*$|^\s*(def|class|function|import|return)\b/.test(l)).length;
  if (codeLike >= Math.max(2, lines.length / 2)) return paragraph;
  return paragraph.replace(/([a-z])-\n([a-z])/g, '$1$2').replace(/\s*\n\s*/g, ' ');
}

/** Chunk PDF pages: paragraphs packed across pages, with exact page ranges. */
export function chunkPages(
  sourceId: string,
  pages: ChunkSourcePage[],
  options: { wordsPerChunk?: number; overlapWords?: number } = {}
): SourceChunk[] {
  const target = options.wordsPerChunk ?? DEFAULT_WORDS_PER_CHUNK;
  const overlap = Math.min(options.overlapWords ?? DEFAULT_OVERLAP_WORDS, Math.floor(target / 3));
  const units: PackUnit[] = [];
  for (const page of pages) {
    if (!page.text.trim()) continue;
    for (const block of splitBlocks(page.text)) {
      const text = /^\s*(```|~~~)/.test(block) ? block : unwrapPdfParagraph(block);
      units.push(...blockToUnits(text, target, { page: page.pageNumber }));
    }
  }
  const packed = packUnits(units, { target, overlap });
  return toSourceChunks(sourceId, packed, chunk => {
    const pagesIn = chunk.units.map(u => u.page).filter((p): p is number => typeof p === 'number');
    const pageStart = pagesIn.length ? Math.min(...pagesIn) : undefined;
    const pageEnd = pagesIn.length ? Math.max(...pagesIn) : undefined;
    return { pageStart, pageEnd, sectionTitle: pageStart ? `Page ${pageStart}` : undefined };
  });
}

/* ─── Video transcripts ─────────────────────────────────────────────── */

export interface TimedSegment {
  /** Seconds from the start of the media. */
  start: number;
  duration: number;
  text: string;
}

export interface VideoChapter {
  title: string;
  start: number;
}

function sentenceEnds(text: string): boolean {
  return /[.!?…]["')\]]?$/.test(text.trim());
}

/**
 * Chunk a timed transcript into passages that respect chapter boundaries and
 * try to end on a sentence. Each chunk records its start and end time so
 * answers can cite and seek to the exact moment in the video.
 */
export function chunkTimedSegments(
  sourceId: string,
  segments: TimedSegment[],
  options: { chapters?: VideoChapter[]; wordsPerChunk?: number; overlapWords?: number; documentTitle?: string } = {}
): SourceChunk[] {
  const target = options.wordsPerChunk ?? VIDEO_WORDS_PER_CHUNK;
  const overlap = Math.min(options.overlapWords ?? VIDEO_OVERLAP_WORDS, Math.floor(target / 3));
  const chapters = [...(options.chapters ?? [])].sort((a, b) => a.start - b.start);
  const chapterAt = (t: number) => {
    let current: VideoChapter | undefined;
    for (const ch of chapters) if (ch.start <= t + 0.5) current = ch;
    return current;
  };

  const cleaned = segments
    .map(s => ({ ...s, text: s.text.replace(/\s+/g, ' ').trim() }))
    .filter(s => s.text && s.text !== '[Music]');

  const chunks: SourceChunk[] = [];
  let buffer: Array<TimedSegment & { words: number }> = [];
  let bufferWords = 0;
  // Words added since the last flush. A buffer holding only carried-over
  // overlap must never become a chunk of its own.
  let freshWords = 0;

  const flush = () => {
    if (buffer.length === 0 || freshWords === 0) return;
    const first = buffer[0];
    const last = buffer[buffer.length - 1];
    const chapter = chapterAt(first.start);
    const text = buffer.map(s => s.text).join(' ');
    chunks.push({
      id: `${sourceId}:${chunks.length}`,
      sourceId,
      chunkIndex: chunks.length,
      text,
      wordCount: bufferWords,
      sectionTitle: chapter?.title ?? options.documentTitle,
      headingPath: chapter ? [options.documentTitle, chapter.title].filter(Boolean) as string[] : undefined,
      startSeconds: Math.max(0, Math.floor(first.start)),
      endSeconds: Math.ceil(last.start + (last.duration || 0)),
    });

    // Carry a little context into the next chunk, unless a chapter starts.
    const carried: typeof buffer = [];
    let carriedWords = 0;
    for (let i = buffer.length - 1; i >= 0 && carriedWords < overlap; i -= 1) {
      carried.unshift(buffer[i]);
      carriedWords += buffer[i].words;
    }
    buffer = carriedWords < bufferWords ? carried : [];
    bufferWords = buffer.reduce((n, s) => n + s.words, 0);
    freshWords = 0;
  };

  for (let i = 0; i < cleaned.length; i += 1) {
    const seg = cleaned[i];
    const words = wordsOf(seg.text).length;

    const startsChapter = chapters.some(ch => Math.abs(ch.start - seg.start) < 1.5 && ch.start > 0);
    if (startsChapter) {
      // Close the previous chapter (if it has new text) and start clean:
      // no overlap is carried across a chapter boundary.
      if (freshWords > 0) flush();
      buffer = [];
      bufferWords = 0;
      freshWords = 0;
    }

    buffer.push({ ...seg, words });
    bufferWords += words;
    freshWords += words;

    const atSentence = sentenceEnds(seg.text);
    if (bufferWords >= target * 1.35 || (bufferWords >= target && atSentence)) flush();
  }

  flush(); // no-op when only carried overlap remains
  return reindexChunks(sourceId, chunks);
}

/* ─── Storage (Postgres) ────────────────────────────────────────────── */

export {
  saveSourceChunks,
  getSourceChunks,
  getChunksByIndex,
  countSourceChunks,
} from '@/lib/storage/source-store';

/**
 * Retrieve the chunks most relevant to `query` from one source.
 * Hybrid vector + full-text search; see src/lib/retrieval.ts.
 */
export async function retrieveSourceChunks(
  sourceId: string,
  query: string,
  options: { limit?: number; maxChars?: number } = {}
): Promise<SourceChunk[]> {
  const { searchChunks } = await import('@/lib/retrieval');
  const hits = await searchChunks({ sourceIds: [sourceId], query, limit: options.limit, maxChars: options.maxChars });
  return hits.map(h => h.chunk).sort((a, b) => a.chunkIndex - b.chunkIndex);
}

export function formatTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return `${h > 0 ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

export function formatChunkLabel(chunk: SourceChunk): string {
  const parts: string[] = [];

  if (chunk.headingPath && chunk.headingPath.length > 1) {
    parts.push(`Path: ${chunk.headingPath.join(' > ')}`);
  } else if (chunk.sectionTitle) {
    parts.push(`Section: ${chunk.sectionTitle}`);
  }

  if (chunk.pageStart) {
    parts.push(
      chunk.pageEnd && chunk.pageEnd !== chunk.pageStart
        ? `Page ${chunk.pageStart}-${chunk.pageEnd}`
        : `Page ${chunk.pageStart}`
    );
  }

  if (typeof chunk.startSeconds === 'number') {
    parts.push(`Time ${formatTimestamp(chunk.startSeconds)}`);
  }

  parts.push(`Chunk ${chunk.chunkIndex + 1}`);
  return parts.join(' | ');
}

export function formatChunksForPrompt(chunks: SourceChunk[]): string {
  return chunks.map(chunk => `[${formatChunkLabel(chunk)}]\n${chunk.text}`).join('\n\n---\n\n');
}

/**
 * Build a context that represents the WHOLE source within a character budget.
 * Picks evenly spaced chunks and gives each a fixed share of the budget, so a
 * 500-chunk textbook is sampled from cover to cover instead of being cut off
 * after the first few chapters. When an ingest-time study guide exists, its
 * section summaries are put first as a compact map of the entire source.
 */
export async function buildSourceCoverageContext(sourceId: string, maxChars = 60000): Promise<string | null> {
  const { getSourceChunks } = await import('@/lib/storage/source-store');
  const chunks = await getSourceChunks(sourceId);
  if (chunks.length === 0) return null;

  let outline = '';
  try {
    const { getArtifact } = await import('@/lib/storage/source-store');
    const guide = await getArtifact<{ sections?: Array<{ title: string; summary: string }> }>(sourceId, 'study_guide');
    if (guide?.sections?.length) {
      outline =
        '=== SECTION SUMMARIES (covers the entire source) ===\n' +
        guide.sections.map(sec => `- ${sec.title}: ${sec.summary}`).join('\n');
      outline = outline.slice(0, Math.floor(maxChars * 0.25));
    }
  } catch {
    // study guide is optional
  }

  const budget = maxChars - outline.length - 200;
  const perChunkTarget = 1200;
  const count = Math.max(1, Math.min(chunks.length, Math.floor(budget / perChunkTarget)));
  const stride = chunks.length / count;
  const picked: SourceChunk[] = [];
  for (let i = 0; i < count; i += 1) {
    picked.push(chunks[Math.min(chunks.length - 1, Math.floor(i * stride))]);
  }
  const perChunk = Math.floor(budget / picked.length) - 60;

  const excerpts = picked
    .map(chunk => {
      let text = chunk.text;
      if (text.length > perChunk) {
        const cut = text.slice(0, perChunk);
        const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('\n'));
        text = (lastStop > perChunk * 0.6 ? cut.slice(0, lastStop + 1) : cut) + ' …';
      }
      return `[${formatChunkLabel(chunk)}]\n${text}`;
    })
    .join('\n\n---\n\n');

  const totalWords = chunks.reduce((n, c) => n + c.wordCount, 0);
  const sampled = picked.length < chunks.length || picked.some(c => c.text.length > perChunk);
  // Tell the model plainly when it cannot see everything, so it can tell the learner.
  const note = sampled
    ? `=== COVERAGE NOTE ===\nThis source is long (about ${totalWords.toLocaleString('en-US')} words), too long to include in full. ` +
      `Below are ${picked.length} evenly spaced excerpts${outline ? ' plus section summaries' : ''}. ` +
      'If the learner asks for something specific that is not shown here, say so briefly and suggest they ask about that part directly ' +
      '(a direct question searches the whole source). Do not invent content you cannot see.\n\n'
    : '';
  return note + (outline ? `${outline}\n\n=== EXCERPTS ===\n\n` : '') + excerpts;
}
