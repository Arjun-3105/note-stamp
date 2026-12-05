/**
 * Persistent storage for source content: full text, PDF pages, chunks (with
 * embeddings) and cached generated artifacts. Everything lives in Postgres so
 * it survives serverless cold starts and is shared by every instance.
 */
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import type { SourceChunk, ChunkSourcePage } from '@/lib/source-chunks';
import { toPgVector } from '@/lib/embeddings';

const INSERT_BATCH = 200;

/* ─── Full text ─────────────────────────────────────────────────────── */

export async function saveSourceDocument(sourceId: string, userId: string, content: string): Promise<void> {
  const { error } = await supabaseServer.from(TABLES.SOURCE_DOCUMENTS).upsert(
    { sourceId, userId, content, charCount: content.length, updatedAt: new Date().toISOString() },
    { onConflict: 'sourceId' }
  );
  if (error) throw new Error(`Failed to save source document: ${error.message}`);
}

export async function getSourceDocument(sourceId: string): Promise<string | null> {
  const { data, error } = await supabaseServer
    .from(TABLES.SOURCE_DOCUMENTS)
    .select('content')
    .eq('sourceId', sourceId)
    .maybeSingle();
  if (error) {
    console.error('[source-store] getSourceDocument:', error.message);
    return null;
  }
  return data?.content ?? null;
}

/* ─── Pages ─────────────────────────────────────────────────────────── */

export async function saveSourcePages(sourceId: string, pages: ChunkSourcePage[]): Promise<void> {
  await supabaseServer.from(TABLES.SOURCE_PAGES).delete().eq('sourceId', sourceId);
  for (let i = 0; i < pages.length; i += INSERT_BATCH) {
    const rows = pages.slice(i, i + INSERT_BATCH).map(p => ({ sourceId, pageNumber: p.pageNumber, text: p.text }));
    const { error } = await supabaseServer.from(TABLES.SOURCE_PAGES).insert(rows);
    if (error) throw new Error(`Failed to save source pages: ${error.message}`);
  }
}

export async function getSourcePages(sourceId: string): Promise<ChunkSourcePage[]> {
  const pages: ChunkSourcePage[] = [];
  // PostgREST caps responses at 1000 rows, so page through large PDFs.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseServer
      .from(TABLES.SOURCE_PAGES)
      .select('pageNumber, text')
      .eq('sourceId', sourceId)
      .order('pageNumber', { ascending: true })
      .range(from, from + 999);
    if (error) {
      console.error('[source-store] getSourcePages:', error.message);
      break;
    }
    pages.push(...(data as ChunkSourcePage[]));
    if (!data || data.length < 1000) break;
  }
  return pages;
}

export async function getSourcePage(sourceId: string, pageNumber: number): Promise<ChunkSourcePage | null> {
  const { data } = await supabaseServer
    .from(TABLES.SOURCE_PAGES)
    .select('pageNumber, text')
    .eq('sourceId', sourceId)
    .eq('pageNumber', pageNumber)
    .maybeSingle();
  return (data as ChunkSourcePage) ?? null;
}

export async function getSourcePageCount(sourceId: string): Promise<number> {
  const { count } = await supabaseServer
    .from(TABLES.SOURCE_PAGES)
    .select('id', { count: 'exact', head: true })
    .eq('sourceId', sourceId);
  return count ?? 0;
}

/* ─── Chunks ────────────────────────────────────────────────────────── */

interface ChunkRow {
  sourceId: string;
  chunkIndex: number;
  text: string;
  wordCount: number;
  pageStart: number | null;
  pageEnd: number | null;
  sectionTitle: string | null;
  headingPath: string[] | null;
  startSeconds: number | null;
  endSeconds: number | null;
}

const CHUNK_COLUMNS =
  'sourceId, chunkIndex, text, wordCount, pageStart, pageEnd, sectionTitle, headingPath, startSeconds, endSeconds';

export function rowToChunk(row: ChunkRow): SourceChunk {
  return {
    id: `${row.sourceId}:${row.chunkIndex}`,
    sourceId: row.sourceId,
    chunkIndex: row.chunkIndex,
    text: row.text,
    wordCount: row.wordCount,
    pageStart: row.pageStart ?? undefined,
    pageEnd: row.pageEnd ?? undefined,
    sectionTitle: row.sectionTitle ?? undefined,
    headingPath: Array.isArray(row.headingPath) ? row.headingPath : undefined,
    startSeconds: row.startSeconds ?? undefined,
    endSeconds: row.endSeconds ?? undefined,
  };
}

export interface SaveChunksOptions {
  userId?: string;
  workspaceId?: string;
  embeddings?: number[][] | null;
  embeddingModel?: string;
}

/** Replace all chunks of a source. Embeddings, when given, align by position. */
export async function saveSourceChunks(
  sourceId: string,
  chunks: SourceChunk[],
  options: SaveChunksOptions = {}
): Promise<void> {
  const { error: deleteError } = await supabaseServer.from(TABLES.SOURCE_CHUNKS).delete().eq('sourceId', sourceId);
  if (deleteError) throw new Error(`Failed to clear old chunks: ${deleteError.message}`);

  for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
    const rows = chunks.slice(i, i + INSERT_BATCH).map((chunk, offset) => {
      const vector = options.embeddings?.[i + offset];
      return {
        sourceId,
        chunkIndex: chunk.chunkIndex,
        text: chunk.text,
        wordCount: chunk.wordCount,
        pageStart: chunk.pageStart ?? null,
        pageEnd: chunk.pageEnd ?? null,
        sectionTitle: chunk.sectionTitle ?? null,
        headingPath: chunk.headingPath ?? null,
        startSeconds: chunk.startSeconds ?? null,
        endSeconds: chunk.endSeconds ?? null,
        userId: options.userId ?? null,
        workspaceId: options.workspaceId ?? null,
        embedding: vector ? toPgVector(vector) : null,
        embeddingModel: vector ? options.embeddingModel ?? null : null,
      };
    });
    const { error } = await supabaseServer.from(TABLES.SOURCE_CHUNKS).insert(rows);
    if (error) throw new Error(`Failed to save source chunks: ${error.message}`);
  }
}

export async function getSourceChunks(sourceId: string): Promise<SourceChunk[]> {
  const chunks: SourceChunk[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseServer
      .from(TABLES.SOURCE_CHUNKS)
      .select(CHUNK_COLUMNS)
      .eq('sourceId', sourceId)
      .order('chunkIndex', { ascending: true })
      .range(from, from + 999);
    if (error) {
      console.error('[source-store] getSourceChunks:', error.message);
      break;
    }
    chunks.push(...(data as unknown as ChunkRow[]).map(rowToChunk));
    if (!data || data.length < 1000) break;
  }
  return chunks;
}

export async function getChunksByIndex(sourceId: string, indexes: number[]): Promise<SourceChunk[]> {
  if (indexes.length === 0) return [];
  const { data, error } = await supabaseServer
    .from(TABLES.SOURCE_CHUNKS)
    .select(CHUNK_COLUMNS)
    .eq('sourceId', sourceId)
    .in('chunkIndex', indexes)
    .order('chunkIndex', { ascending: true });
  if (error) return [];
  return (data as unknown as ChunkRow[]).map(rowToChunk);
}

export async function countSourceChunks(sourceId: string): Promise<number> {
  const { count } = await supabaseServer
    .from(TABLES.SOURCE_CHUNKS)
    .select('id', { count: 'exact', head: true })
    .eq('sourceId', sourceId);
  return count ?? 0;
}

/** Remove every stored artifact of a source (used on failed ingest and delete). */
export async function deleteSourceContent(sourceId: string): Promise<void> {
  await Promise.all([
    supabaseServer.from(TABLES.SOURCE_CHUNKS).delete().eq('sourceId', sourceId),
    supabaseServer.from(TABLES.SOURCE_PAGES).delete().eq('sourceId', sourceId),
    supabaseServer.from(TABLES.SOURCE_DOCUMENTS).delete().eq('sourceId', sourceId),
    supabaseServer.from(TABLES.SOURCE_ARTIFACTS).delete().eq('sourceId', sourceId),
  ]);
}

/* ─── Artifacts (cached generations) ────────────────────────────────── */

export type ArtifactKind = 'study_guide' | 'roadmap' | 'prereqs' | 'concept_map' | string;

export async function getArtifact<T = unknown>(sourceId: string, kind: ArtifactKind, key = 'default'): Promise<T | null> {
  const { data, error } = await supabaseServer
    .from(TABLES.SOURCE_ARTIFACTS)
    .select('data')
    .eq('sourceId', sourceId)
    .eq('kind', kind)
    .eq('key', key)
    .maybeSingle();
  if (error || !data) return null;
  return data.data as T;
}

export async function saveArtifact(
  sourceId: string,
  kind: ArtifactKind,
  data: unknown,
  options: { key?: string; model?: string } = {}
): Promise<void> {
  const { error } = await supabaseServer.from(TABLES.SOURCE_ARTIFACTS).upsert(
    {
      sourceId,
      kind,
      key: options.key ?? 'default',
      data,
      model: options.model ?? null,
      updatedAt: new Date().toISOString(),
    },
    { onConflict: 'sourceId,kind,key' }
  );
  if (error) console.error('[source-store] saveArtifact:', error.message);
}
