/**
 * Pure helpers for building tutor context: numbering retrieved passages into
 * citations and flattening notes. No I/O, so they are unit-testable.
 */
import { formatChunkLabel } from '@/lib/source-chunks';
import type { SourceChunk } from '@/lib/source-chunks';
import type { ChatCitation } from '@/lib/db/chat-sessions';

const SNIPPET_CHARS = 220;

/** The shape of a retrieval hit this module needs. */
export interface PassageHit {
  chunk: SourceChunk;
}

/** Notes are stored as Tiptap JSON or HTML; reduce either to plain text. */
export function noteToPlainText(content: string): string {
  const trimmed = (content || '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const out: string[] = [];
      const walk = (node: unknown) => {
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        if (!node || typeof node !== 'object') return;
        const n = node as { text?: unknown; content?: unknown; children?: unknown };
        if (typeof n.text === 'string') out.push(n.text);
        if (typeof n.content === 'string') out.push(n.content);
        if (Array.isArray(n.content)) {
          n.content.forEach(walk);
          out.push('\n');
        }
        if (Array.isArray(n.children)) n.children.forEach(walk);
      };
      walk(JSON.parse(trimmed));
      return out.join('').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
    } catch {
      // fall through to HTML stripping
    }
  }
  return trimmed
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h\d)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SNIPPET_CHARS ? `${flat.slice(0, SNIPPET_CHARS)}…` : flat;
}

/** Number passages in reading order (grouped by source), build citations. */
export function numberPassages(hits: PassageHit[], titles: Map<string, string>, multiSource: boolean) {
  const sourceOrder = new Map<string, number>();
  hits.forEach(h => {
    if (!sourceOrder.has(h.chunk.sourceId)) sourceOrder.set(h.chunk.sourceId, sourceOrder.size);
  });
  const ordered = [...hits].sort(
    (a, b) =>
      (sourceOrder.get(a.chunk.sourceId)! - sourceOrder.get(b.chunk.sourceId)!) || a.chunk.chunkIndex - b.chunk.chunkIndex
  );

  const citations: ChatCitation[] = [];
  const blocks: string[] = [];
  ordered.forEach((hit, i) => {
    const n = i + 1;
    const c = hit.chunk;
    const label = formatChunkLabel(c);
    const sourceTitle = titles.get(c.sourceId);
    citations.push({
      n,
      label,
      sourceId: c.sourceId,
      sourceTitle,
      chunkIndex: c.chunkIndex,
      pageStart: c.pageStart,
      pageEnd: c.pageEnd,
      startSeconds: c.startSeconds,
      sectionTitle: c.headingPath?.length ? c.headingPath[c.headingPath.length - 1] : c.sectionTitle,
      snippet: snippet(c.text),
    });
    const header = multiSource && sourceTitle ? `[${n}] Source: "${sourceTitle}" | ${label}` : `[${n}] ${label}`;
    blocks.push(`${header}\n${c.text}`);
  });

  const content = blocks.length
    ? `SOURCE PASSAGES (cite by number):\n\n${blocks.join('\n\n---\n\n')}`
    : 'SOURCE PASSAGES: none matched this question. Tell the learner the source does not seem to cover it, and suggest what to search for or re-read.';
  return { content, citations };
}

