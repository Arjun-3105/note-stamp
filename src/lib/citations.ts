/**
 * Citation parsing for tutor answers.
 *
 * Two formats are understood:
 *  - Numbered: "[2]", "[1][3]", "[1, 3]" resolved against the citation list the
 *    server sends with each answer (see stream-protocol.ts).
 *  - Legacy labels: "[Section: X | Page 3-4 | Time 4:05 | Chunk 7]" written
 *    straight into older answers, plus bare timestamps like "[12:34]".
 * Anything else in brackets (including markdown links) is left as text.
 *
 * Pure module: safe to import in client components.
 */
import type { StreamCitation } from '@/lib/assistant/stream-protocol';

export type { StreamCitation };

export interface ParsedCitation {
  label: string;
  /** Number shown in the answer, for numbered citations. */
  n?: number;
  sourceId?: string;
  sourceTitle?: string;
  sectionTitle?: string;
  pageStart?: number;
  pageEnd?: number;
  /** 0-based chunk index. */
  chunkIndex?: number;
  /** Video position in seconds. */
  timeSeconds?: number;
  snippet?: string;
}

/** "4:05" → 245, "1:02:03" → 3723. Returns undefined for anything else. */
export function parseTimestamp(value: string): number | undefined {
  const match = value.trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
  if (!match) return undefined;
  const [, h, m, s] = match;
  const sec = Number(s);
  if (sec >= 60) return undefined;
  return (h ? Number(h) * 3600 : 0) + Number(m) * 60 + sec;
}

export function formatCitationTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const LABEL_HINT = /^(?:Section:|Path:|Page\s+\d|Time\s+\d|Chunk\s+\d)/i;

function parseLegacyLabel(label: string): ParsedCitation | null {
  const bareTime = parseTimestamp(label);
  if (bareTime !== undefined) return { label, timeSeconds: bareTime };

  const parts = label.split('|').map(p => p.trim()).filter(Boolean);
  if (parts.length === 0 || !parts.some(p => LABEL_HINT.test(p))) return null;

  const citation: ParsedCitation = { label };
  for (const part of parts) {
    if (/^Section:/i.test(part)) citation.sectionTitle = part.replace(/^Section:/i, '').trim();
    else if (/^Path:/i.test(part)) citation.sectionTitle = part.replace(/^Path:/i, '').trim();
    else if (/^Page/i.test(part)) {
      const m = part.match(/Page\s+(\d+)(?:\s*-\s*(\d+))?/i);
      if (m) {
        citation.pageStart = Number(m[1]);
        citation.pageEnd = m[2] ? Number(m[2]) : citation.pageStart;
      }
    } else if (/^Time/i.test(part)) {
      const t = parseTimestamp(part.replace(/^Time/i, ''));
      if (t !== undefined) citation.timeSeconds = t;
    } else if (/^Chunk/i.test(part)) {
      const m = part.match(/Chunk\s+(\d+)/i);
      if (m) citation.chunkIndex = Number(m[1]) - 1;
    }
  }
  return citation;
}

export function citationFromRef(ref: StreamCitation): ParsedCitation {
  return {
    label: ref.label,
    n: ref.n,
    sourceId: ref.sourceId,
    sourceTitle: ref.sourceTitle,
    sectionTitle: ref.sectionTitle,
    pageStart: ref.pageStart,
    pageEnd: ref.pageEnd,
    chunkIndex: ref.chunkIndex,
    timeSeconds: ref.startSeconds,
    snippet: ref.snippet,
  };
}

// [content] not followed by "(" (which would be a markdown link) or ":" at
// line start (a link reference definition is rare enough to ignore).
const BRACKET_RE = /\[([^\]\n]{1,200})\](?!\()/g;
const NUMBERED_RE = /^\s*\d+(?:\s*,\s*\d+)*\s*$/;

export type CitationPart = { type: 'text'; content: string } | { type: 'citation'; content: ParsedCitation };

/**
 * Split an answer into text and citation parts. When `refs` is given, numbered
 * citations resolve against it; unknown numbers stay as plain text.
 */
export function splitTextWithCitations(text: string, refs?: StreamCitation[]): CitationPart[] {
  const byNumber = new Map((refs ?? []).map(r => [r.n, r]));
  const parts: CitationPart[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(BRACKET_RE)) {
    const inner = match[1];
    const start = match.index ?? 0;
    let citations: ParsedCitation[] = [];

    if (NUMBERED_RE.test(inner)) {
      citations = inner
        .split(',')
        .map(n => byNumber.get(Number(n.trim())))
        .filter((r): r is StreamCitation => Boolean(r))
        .map(citationFromRef);
    } else {
      const legacy = parseLegacyLabel(inner);
      if (legacy) citations = [legacy];
    }

    if (citations.length === 0) continue;
    if (start > lastIndex) parts.push({ type: 'text', content: text.slice(lastIndex, start) });
    for (const c of citations) parts.push({ type: 'citation', content: c });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) parts.push({ type: 'text', content: text.slice(lastIndex) });
  return parts;
}

export function parseCitations(text: string, refs?: StreamCitation[]): ParsedCitation[] {
  return splitTextWithCitations(text, refs)
    .filter((p): p is { type: 'citation'; content: ParsedCitation } => p.type === 'citation')
    .map(p => p.content);
}

export function stripCitations(text: string, refs?: StreamCitation[]): string {
  return splitTextWithCitations(text, refs)
    .filter(p => p.type === 'text')
    .map(p => p.content as string)
    .join('')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/** Short chip text for a citation: "2", "p.14", "4:05" or "§". */
export function citationChipText(c: ParsedCitation): string {
  if (c.n !== undefined) return String(c.n);
  if (c.timeSeconds !== undefined) return formatCitationTime(c.timeSeconds);
  if (c.pageStart) return c.pageEnd && c.pageEnd !== c.pageStart ? `p.${c.pageStart}-${c.pageEnd}` : `p.${c.pageStart}`;
  if (c.chunkIndex !== undefined) return `§${c.chunkIndex + 1}`;
  return '§';
}

/**
 * Rewrite citations into markdown links with `#cite-<i>` hrefs so the answer
 * can be rendered by one markdown pass (keeping paragraphs intact). Returns the
 * markdown and the citation for each index.
 */
export function linkifyCitations(text: string, refs?: StreamCitation[]): { markdown: string; citations: ParsedCitation[] } {
  const citations: ParsedCitation[] = [];
  const markdown = splitTextWithCitations(text, refs)
    .map(part => {
      if (part.type === 'text') return part.content;
      citations.push(part.content);
      return `[${citationChipText(part.content)}](#cite-${citations.length - 1})`;
    })
    .join('');
  return { markdown, citations };
}

export interface CitationClickHandler {
  (citation: ParsedCitation): void;
}
