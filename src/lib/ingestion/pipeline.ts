/**
 * The one ingestion pipeline every source type goes through.
 *
 *   extract (route-specific) ─► dedupe ─► create source row ─► store text,
 *   pages and chunks (with embeddings) ─► mark ready ─► study guide (after
 *   the response, so the user is not kept waiting)
 *
 * Any failure after the source row exists marks it `failed` and removes the
 * partial content, so nothing is left stuck in `processing`.
 */
import { after } from 'next/server';
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import { createSource, type Source, type SourceType } from '@/lib/db/sources';
import { verifyWorkspaceAccess } from '@/lib/auth/workspace';
import { calculateInputHash, normalizeText } from '@/lib/ingestion/helpers';
import { IngestError } from '@/lib/ingestion/errors';
import {
  saveSourceDocument,
  saveSourcePages,
  saveSourceChunks,
  deleteSourceContent,
} from '@/lib/storage/source-store';
import { embedDocuments } from '@/lib/embeddings';
import type { SourceChunk, ChunkSourcePage } from '@/lib/source-chunks';
import { generateStudyGuide } from '@/lib/ingestion/study-guide';

export interface PreparedSource {
  sourceType: SourceType;
  title: string;
  url?: string;
  /** Full normalized text, stored for viewing and whole-source generation. */
  document: string;
  /** Chunks built by the route; sourceId placeholders are rewritten here. */
  buildChunks: (sourceId: string) => SourceChunk[];
  pages?: ChunkSourcePage[];
  metadata: Record<string, unknown>;
}

export interface IngestResult {
  source: Source;
  chunkCount: number;
  embedded: boolean;
  deduplicated: boolean;
}

const MIN_WORDS = 30;

/** Text that is sent to the embedding model: heading context + passage. */
function embeddingText(chunk: SourceChunk, title: string): string {
  const path = chunk.headingPath?.length ? chunk.headingPath.join(' > ') : chunk.sectionTitle;
  return `${title}${path && path !== title ? ` > ${path}` : ''}\n\n${chunk.text}`;
}

export async function ingestPreparedSource(
  userId: string,
  workspaceId: string,
  prepared: PreparedSource
): Promise<IngestResult> {
  try {
    await verifyWorkspaceAccess(workspaceId, userId);
  } catch {
    throw new IngestError('FORBIDDEN', 'Workspace not found.');
  }

  const flat = normalizeText(prepared.document);
  const wordCount = flat.split(/\s+/).filter(Boolean).length;
  if (wordCount < MIN_WORDS) {
    throw new IngestError('EMPTY_CONTENT', 'We could not find enough readable text in this source to study from.');
  }

  // Same content already imported into this workspace: reuse it.
  const inputHash = calculateInputHash(flat);
  const { data: existing } = await supabaseServer
    .from(TABLES.SOURCES)
    .select('id')
    .eq('workspaceId', workspaceId)
    .eq('userId', userId)
    .eq('inputHash', inputHash)
    .eq('status', 'ready')
    .limit(1)
    .maybeSingle();
  if (existing?.id) {
    const { getSource } = await import('@/lib/db/sources');
    const source = await getSource(existing.id);
    if (source) return { source, chunkCount: 0, embedded: false, deduplicated: true };
  }

  const source = await createSource({
    workspaceId,
    userId,
    sourceType: prepared.sourceType,
    title: prepared.title.slice(0, 300),
    url: prepared.url,
    inputHash,
    metadata: { ...prepared.metadata, wordCount, language: prepared.metadata.language ?? 'en' },
  });

  try {
    const chunks = prepared.buildChunks(source.$id).map(chunk => ({ ...chunk, sourceId: source.$id, id: `${source.$id}:${chunk.chunkIndex}` }));
    if (chunks.length === 0) {
      throw new IngestError('EMPTY_CONTENT', 'We could not split this source into study passages.');
    }

    let embedded = false;
    let embeddings: number[][] | null = null;
    let embeddingModel: string | undefined;
    try {
      const result = await embedDocuments(chunks.map(c => embeddingText(c, prepared.title)));
      if (result) {
        embeddings = result.vectors;
        embeddingModel = result.model;
        embedded = true;
      }
    } catch (err) {
      // Search still works through full-text; embeddings can be backfilled.
      console.warn('[ingest] embedding failed, continuing with full-text only:', err instanceof Error ? err.message : err);
    }

    await saveSourceDocument(source.$id, userId, prepared.document);
    if (prepared.pages?.length) await saveSourcePages(source.$id, prepared.pages);
    await saveSourceChunks(source.$id, chunks, { userId, workspaceId, embeddings, embeddingModel });

    const { data: ready, error } = await supabaseServer
      .from(TABLES.SOURCES)
      .update({
        status: 'ready',
        rawTextPath: `db:source_documents/${source.$id}`,
        updatedAt: new Date().toISOString(),
        metadata: JSON.stringify({
          ...prepared.metadata,
          wordCount,
          chunkCount: chunks.length,
          embedded,
          embeddingModel: embeddingModel ?? null,
        }),
      })
      .eq('id', source.$id)
      .select()
      .single();
    if (error) throw new IngestError('STORAGE_FAILED', 'Could not save the imported source.', error.message);

    // Build the study guide after the response is sent.
    after(async () => {
      try {
        await generateStudyGuide(source.$id, { userId, title: prepared.title, sourceType: prepared.sourceType });
      } catch (err) {
        console.warn('[ingest] study guide generation failed:', err instanceof Error ? err.message : err);
      }
    });

    const { getSource } = await import('@/lib/db/sources');
    return {
      source: (await getSource(ready.id)) ?? source,
      chunkCount: chunks.length,
      embedded,
      deduplicated: false,
    };
  } catch (err) {
    await deleteSourceContent(source.$id).catch(() => {});
    await supabaseServer
      .from(TABLES.SOURCES)
      .update({
        status: 'failed',
        errorMessage: err instanceof Error ? err.message.slice(0, 500) : 'unknown error',
        updatedAt: new Date().toISOString(),
      })
      .eq('id', source.$id);
    if (err instanceof IngestError) throw err;
    throw new IngestError('STORAGE_FAILED', 'Import failed while saving the source.', err instanceof Error ? err.message : String(err));
  }
}
