/**
 * Structure-aware chunking.
 *
 * Text is cut into blocks first (paragraphs, fenced code, markdown tables),
 * then packed into chunks of roughly `target` words:
 *
 *   - Paragraph and line breaks are preserved, so code and tables survive.
 *   - Code blocks and tables are atomic: they are never cut mid-line, and an
 *     oversized one is split on line boundaries with its fence/header repeated.
 *   - Prose paragraphs larger than the target are split on sentence ends;
 *     only a "sentence" with no punctuation at all is cut by word count.
 *   - Overlap is whole sentences, capped at `overlap` words, and is never
 *     carried across a hard boundary (a new section) or out of code.
 *   - A chunk made only of carried-over overlap is never emitted, and a short
 *     tail is merged into the previous chunk instead of becoming a tiny chunk.
 *   - Small sections are merged with their neighbours (with their heading kept
 *     inline) instead of each becoming a 20-word chunk.
 */

export interface PackUnit {
  text: string;
  words: number;
  /** PDF page this text came from. */
  page?: number;
  /** Index of the section it belongs to (chunkSections). */
  section?: number;
  /** Join to the previous unit with a space instead of a blank line (pieces of one paragraph). */
  continuesParagraph?: boolean;
  /** Code or table: never used as overlap. */
  atomic?: boolean;
  /** Start a new chunk here when the current one already has enough text. */
  boundary?: boolean;
  /** A heading: never end a chunk on it; it moves to the next chunk with its text. */
  keepWithNext?: boolean;
  /** Word offset of this unit in the whole input (for page estimates). */
  offset?: number;
}

export interface PackedChunk {
  text: string;
  words: number;
  units: PackUnit[];
}

export interface PackOptions {
  target: number;
  overlap: number;
  /** Smallest chunk worth emitting on its own; shorter tails merge backwards. */
  minWords?: number;
  /** A boundary only forces a break when the buffer already has this many fresh words. */
  minSectionWords?: number;
}

export function countWords(text: string): number {
  let n = 0;
  for (const part of text.split(/\s+/)) if (part) n += 1;
  return n;
}

const FENCE = /^\s*(```|~~~)/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;

export function isCodeBlock(block: string): boolean {
  return FENCE.test(block);
}

export function isTableBlock(block: string): boolean {
  const lines = block.split('\n').filter(l => l.trim());
  return lines.length >= 2 && lines.every(l => TABLE_ROW.test(l));
}

/** Paragraphs separated by blank lines; a fenced code block stays one block even with blank lines inside. */
export function splitBlocks(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  const push = () => {
    const block = current.join('\n').replace(/\s+$/, '');
    if (block.trim()) blocks.push(block);
    current = [];
  };
  for (const line of lines) {
    if (FENCE.test(line)) {
      if (!inFence) {
        push();
        inFence = true;
        current.push(line);
      } else {
        current.push(line);
        inFence = false;
        push();
      }
      continue;
    }
    if (inFence) {
      current.push(line);
      continue;
    }
    if (!line.trim()) {
      push();
      continue;
    }
    current.push(line);
  }
  push();
  return blocks;
}

/**
 * Sentence split that keeps the punctuation with its sentence and avoids the
 * commonest false breaks (e.g., i.e., Dr., decimals, initials).
 */
export function splitSentences(text: string): string[] {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (!flat) return [];
  const parts = flat.split(/(?<=[.!?…]["')\]]?)\s+(?=["'(\[]?[A-Z0-9])/);
  const out: string[] = [];
  for (const part of parts) {
    const prev = out[out.length - 1];
    if (prev && /(\b(e\.g|i\.e|etc|vs|Dr|Mr|Mrs|Ms|Prof|Fig|No|St|Inc|Ltd|Jr|Sr)\.|\b[A-Z]\.)$/.test(prev)) {
      out[out.length - 1] = `${prev} ${part}`;
    } else {
      out.push(part);
    }
  }
  return out;
}

function hardSplitWords(text: string, size: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(' '));
  return out;
}

/** Split an oversized code block or table on line boundaries, repeating the fence or header row. */
function splitAtomicBlock(block: string, maxWords: number): string[] {
  const lines = block.split('\n');
  let prefix: string[] = [];
  let suffix: string[] = [];
  let body = lines;
  if (isCodeBlock(block)) {
    prefix = [lines[0]];
    const closes = lines.length > 1 && FENCE.test(lines[lines.length - 1]);
    suffix = [closes ? lines[lines.length - 1] : '```'];
    body = lines.slice(1, closes ? -1 : undefined);
  } else if (isTableBlock(block) && lines.length > 2 && /^[\s|:-]+$/.test(lines[1])) {
    prefix = lines.slice(0, 2);
    body = lines.slice(2);
  }
  const overhead = countWords(prefix.join(' ')) + countWords(suffix.join(' '));
  const budget = Math.max(20, maxWords - overhead);
  const pieces: string[] = [];
  let current: string[] = [];
  let words = 0;
  for (const line of body) {
    const w = countWords(line);
    if (words + w > budget && current.length) {
      pieces.push([...prefix, ...current, ...suffix].join('\n'));
      current = [];
      words = 0;
    }
    current.push(line);
    words += w;
  }
  if (current.length) pieces.push([...prefix, ...current, ...suffix].join('\n'));
  return pieces;
}

/**
 * Turn one block into units no larger than `target` words. Prose is grouped
 * into sentence runs; atomic blocks are split on lines.
 */
export function blockToUnits(block: string, target: number, base: Omit<PackUnit, 'text' | 'words'> = {}): PackUnit[] {
  const words = countWords(block);
  const atomic = isCodeBlock(block) || isTableBlock(block);
  if (words <= target) return [{ ...base, text: block, words, atomic }];
  if (atomic) {
    return splitAtomicBlock(block, target).map((text, i) => ({
      ...base,
      text,
      words: countWords(text),
      atomic: true,
      boundary: i === 0 ? base.boundary : false,
    }));
  }

  const pieces: string[] = [];
  let current: string[] = [];
  let count = 0;
  for (const sentence of splitSentences(block)) {
    const w = countWords(sentence);
    if (w > target) {
      if (current.length) pieces.push(current.join(' '));
      current = [];
      count = 0;
      pieces.push(...hardSplitWords(sentence, target));
      continue;
    }
    if (count + w > target && current.length) {
      pieces.push(current.join(' '));
      current = [];
      count = 0;
    }
    current.push(sentence);
    count += w;
  }
  if (current.length) pieces.push(current.join(' '));
  return pieces.map((text, i) => ({
    ...base,
    text,
    words: countWords(text),
    continuesParagraph: i > 0,
    boundary: i === 0 ? base.boundary : false,
  }));
}

function joinUnits(units: PackUnit[]): string {
  let out = '';
  units.forEach((u, i) => {
    if (i === 0) out = u.text;
    else out += (u.continuesParagraph ? ' ' : '\n\n') + u.text;
  });
  return out;
}

/** Trailing whole sentences of a prose unit, at most `maxWords` words. */
function overlapTail(unit: PackUnit, maxWords: number): PackUnit | null {
  if (unit.atomic || maxWords <= 0) return null;
  const sentences = splitSentences(unit.text);
  const kept: string[] = [];
  let words = 0;
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    const w = countWords(sentences[i]);
    if (words + w > maxWords) break;
    kept.unshift(sentences[i]);
    words += w;
  }
  // Overlap that is the whole unit adds nothing but duplication.
  if (kept.length === 0 || kept.length === sentences.length) return null;
  return { ...unit, text: kept.join(' '), words, continuesParagraph: false, boundary: false };
}

/** Greedy packing of units into chunks; see the module comment for the rules. */
export function packUnits(units: PackUnit[], options: PackOptions): PackedChunk[] {
  const target = options.target;
  const max = Math.round(target * 1.5);
  const minWords = options.minWords ?? Math.max(40, Math.round(target * 0.2));
  const minSectionWords = options.minSectionWords ?? Math.max(60, Math.round(target * 0.35));

  const chunks: PackedChunk[] = [];
  let buffer: PackUnit[] = [];
  let carried = 0; // leading units of `buffer` that are overlap from the previous chunk
  let fresh = 0; // words added since the last emit

  const emit = (allowOverlap: boolean) => {
    if (fresh === 0) {
      buffer = [];
      carried = 0;
      return;
    }
    // A trailing heading belongs with the text that follows it.
    const held: PackUnit[] = [];
    while (buffer.length > carried + 1 && buffer[buffer.length - 1].keepWithNext) held.unshift(buffer.pop()!);
    const words = buffer.reduce((n, u) => n + u.words, 0);
    chunks.push({ text: joinUnits(buffer), words, units: buffer });
    const last = buffer[buffer.length - 1];
    const tail = allowOverlap && !held.length && last ? overlapTail(last, options.overlap) : null;
    buffer = [...(tail ? [tail] : []), ...held];
    carried = tail ? 1 : 0;
    fresh = held.reduce((n, u) => n + u.words, 0);
  };

  /** Fold a short run of fresh text into the previous chunk instead of emitting a scrap. */
  const foldIntoPrevious = (): boolean => {
    const prev = chunks[chunks.length - 1];
    if (!prev || fresh === 0 || fresh >= minWords || prev.words + fresh > max) return false;
    const freshUnits = buffer.slice(carried);
    prev.units = [...prev.units, ...freshUnits];
    prev.text = joinUnits(prev.units);
    prev.words += fresh;
    buffer = [];
    carried = 0;
    fresh = 0;
    return true;
  };

  for (const unit of units) {
    if (unit.boundary) {
      if (fresh >= minSectionWords) emit(false);
      else if (foldIntoPrevious()) {
        // the tail of the previous section joined its chunk; this section starts clean
      } else if (fresh === 0) {
        buffer = [];
        carried = 0;
      }
      // otherwise: a small section in progress keeps merging with this one
    }
    const bufferWords = buffer.reduce((n, u) => n + u.words, 0);
    const overflows = bufferWords + unit.words > target;
    // A buffer that is still small may stretch up to `max` rather than leave a scrap behind.
    const stretch = fresh < minWords && bufferWords + unit.words <= max;
    const onlyHeldHeadings = buffer.slice(carried).every(u => u.keepWithNext);
    if (fresh > 0 && overflows && !stretch && !onlyHeldHeadings) emit(!unit.boundary);
    buffer.push(unit);
    fresh += unit.words;
  }

  if (fresh > 0 && !foldIntoPrevious()) emit(false);
  return chunks;
}
