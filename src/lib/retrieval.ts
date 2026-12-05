/**
 * Hybrid retrieval over source chunks.
 *
 * 1. Find which embedding model embedded the target sources, and embed the
 *    query with that same model family (or skip vectors if none can).
 * 2. Ask Postgres for Reciprocal Rank Fusion of exact, source-scoped vector
 *    similarity and OR-semantics full-text rank (`match_source_chunks`).
 *    Over-fetch candidates.
 * 3. Drop near-duplicate passages (re-imports, heavy overlap).
 * 4. Optionally rerank with a cross-encoder (src/lib/rerank.ts).
 * 5. Expand the strongest hits with their neighbouring chunks, because a
 *    passage cut mid-explanation teaches badly.
 * 6. Fit everything into a character budget.
 *
 * If the RPC is missing (migration not applied yet) it falls back to an
 * in-process lexical scorer so the app still works, just less well.
 */
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import { embedQuery, toPgVector, compatibleModelIds } from '@/lib/embeddings';
import { rerank, rerankEnabled } from '@/lib/rerank';
import { getSourceChunks, getChunksByIndex, rowToChunk } from '@/lib/storage/source-store';
import type { SourceChunk } from '@/lib/source-chunks';

export interface RetrievedChunk {
  chunk: SourceChunk;
  score: number;
  /** True when included only as context around a stronger hit. */
  neighbor?: boolean;
}

export interface SearchOptions {
  sourceIds: string[];
  query: string;
  limit?: number;
  maxChars?: number;
  /** Add the chunk before/after strong hits (default true). */
  expandNeighbors?: boolean;
}

const DEFAULT_LIMIT = 8;
const DEFAULT_MAX_CHARS = 24_000;
const MAX_CANDIDATES = 40;

export async function searchChunks(options: SearchOptions): Promise<RetrievedChunk[]> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const query = options.query.trim();
  if (options.sourceIds.length === 0) return [];

  const useRerank = Boolean(query) && rerankEnabled();
  const candidateCount = Math.min(MAX_CANDIDATES, useRerank ? limit * 3 : limit * 2);

  let hits: RetrievedChunk[] | null = null;
  if (query) {
    hits = await hybridSearch(options.sourceIds, query, candidateCount);
  }
  if (hits === null) {
    hits = await lexicalSearch(options.sourceIds, query, candidateCount);
  }
  hits = dropNearDuplicates(hits);

  if (useRerank && hits.length > 1) {
    const order = await rerank(query, hits.map(h => h.chunk.text), limit);
    if (order) hits = order.map(o => ({ chunk: hits![o.index].chunk, score: o.score }));
  }
  hits = hits.slice(0, limit);

  if (hits.length === 0 && options.sourceIds.length === 1) {
    // Nothing matched: give the opening of the source rather than nothing.
    const opening = await getChunksByIndex(options.sourceIds[0], Array.from({ length: Math.min(limit, 4) }, (_, i) => i));
    hits = opening.map(chunk => ({ chunk, score: 0 }));
  }

  if (options.expandNeighbors !== false) {
    hits = await expandNeighbors(hits, limit);
  }
  return fitBudget(hits, maxChars);
}

/* ─── Which model embedded these sources ────────────────────────────── */

const MODEL_CACHE_TTL_MS = 10 * 60_000;
const sourceModelCache = new Map<string, { model: string | null; at: number }>();

async function sourceEmbeddingModel(sourceId: string): Promise<string | null> {
  const cached = sourceModelCache.get(sourceId);
  if (cached && Date.now() - cached.at < MODEL_CACHE_TTL_MS) return cached.model;
  const { data } = await supabaseServer
    .from(TABLES.SOURCE_CHUNKS)
    .select('embeddingModel')
    .eq('sourceId', sourceId)
    .not('embeddingModel', 'is', null)
    .limit(1)
    .maybeSingle();
  const model = (data as { embeddingModel?: string } | null)?.embeddingModel ?? null;
  // Do not cache "none" for long: a backfill may be running.
  sourceModelCache.set(sourceId, { model, at: model ? Date.now() : Date.now() - MODEL_CACHE_TTL_MS + 60_000 });
  if (sourceModelCache.size > 5_000) sourceModelCache.delete(sourceModelCache.keys().next().value as string);
  return model;
}

/** The model most of the target sources were embedded with (null: none are embedded). */
export async function dominantEmbeddingModel(sourceIds: string[]): Promise<string | null> {
  const models = await Promise.all(sourceIds.slice(0, 100).map(id => sourceEmbeddingModel(id).catch(() => null)));
  const counts = new Map<string, number>();
  for (const m of models) if (m) counts.set(m, (counts.get(m) ?? 0) + 1);
  let best: string | null = null;
  for (const [model, n] of counts) if (!best || n > (counts.get(best) ?? 0)) best = model;
  return best;
}

async function hybridSearch(sourceIds: string[], query: string, limit: number): Promise<RetrievedChunk[] | null> {
  const storedModel = await dominantEmbeddingModel(sourceIds);
  // No embedded chunks: do not pay for a query embedding that cannot match anything.
  const embedding = storedModel ? await embedQuery(query, storedModel) : null;
  const params = {
    p_source_ids: sourceIds,
    p_query_text: query,
    p_query_embedding: embedding ? toPgVector(embedding.vector) : null,
    p_match_count: limit,
  };
  let { data, error } = await supabaseServer.rpc('match_source_chunks', {
    ...params,
    p_embedding_models: storedModel ? compatibleModelIds(storedModel) : null,
  });
  if (error && /p_embedding_models|PGRST202|function/i.test(`${error.code} ${error.message}`)) {
    // Retrieval v2 migration not applied yet: older signature, no model filter.
    ({ data, error } = await supabaseServer.rpc('match_source_chunks', params));
  }
  if (error) {
    console.warn('[retrieval] match_source_chunks unavailable, using lexical fallback:', error.message);
    return null;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data as any[]).map(row => ({ chunk: rowToChunk(row), score: Number(row.score) || 0 }));
}

/* ─── Near-duplicate removal ────────────────────────────────────────── */

function shingles(text: string): Set<string> {
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + 2 < words.length; i += 1) out.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return out;
}

/**
 * Drop a hit whose text is mostly the same as a better-ranked hit (the same
 * passage imported twice, or two chunks that are nearly all overlap).
 * Adjacent chunks normally share far less than the threshold and are kept.
 */
export function dropNearDuplicates(hits: RetrievedChunk[], threshold = 0.7): RetrievedChunk[] {
  const kept: Array<{ hit: RetrievedChunk; sh: Set<string> }> = [];
  for (const hit of hits) {
    const sh = shingles(hit.chunk.text);
    const dup = kept.some(k => {
      const smaller = Math.min(sh.size, k.sh.size);
      if (smaller === 0) return false;
      let common = 0;
      for (const s of sh) if (k.sh.has(s)) common += 1;
      return common / smaller >= threshold;
    });
    if (!dup) kept.push({ hit, sh });
  }
  return kept.map(k => k.hit);
}

async function expandNeighbors(hits: RetrievedChunk[], limit: number): Promise<RetrievedChunk[]> {
  if (hits.length === 0) return hits;
  const have = new Set(hits.map(h => `${h.chunk.sourceId}:${h.chunk.chunkIndex}`));
  const topScore = hits[0].score;
  const strong = hits.slice(0, 3).filter(h => h.score >= topScore * 0.6);

  const wanted = new Map<string, number[]>();
  for (const hit of strong) {
    for (const idx of [hit.chunk.chunkIndex - 1, hit.chunk.chunkIndex + 1]) {
      if (idx < 0 || have.has(`${hit.chunk.sourceId}:${idx}`)) continue;
      const list = wanted.get(hit.chunk.sourceId) ?? [];
      list.push(idx);
      wanted.set(hit.chunk.sourceId, list);
    }
  }

  const extra: RetrievedChunk[] = [];
  for (const [sourceId, indexes] of wanted) {
    const neighbors = await getChunksByIndex(sourceId, indexes);
    for (const chunk of neighbors) extra.push({ chunk, score: 0, neighbor: true });
  }
  return [...hits, ...extra.slice(0, Math.max(2, Math.ceil(limit / 3)))];
}

function fitBudget(hits: RetrievedChunk[], maxChars: number): RetrievedChunk[] {
  const out: RetrievedChunk[] = [];
  let used = 0;
  for (const hit of hits) {
    const len = hit.chunk.text.length;
    if (used + len > maxChars && out.length > 0) continue;
    out.push(hit);
    used += len;
  }
  return out;
}

/* ─── Lexical fallback ──────────────────────────────────────────────── */

const STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'when', 'where', 'why', 'how',
  'into', 'about', 'your', 'you', 'are', 'was', 'were', 'have', 'has', 'had', 'does', 'did',
  'can', 'explain', 'tell', 'please', 'mean', 'means',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter(t => t.length > 2 && !STOP.has(t));
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lexicalScore(chunk: SourceChunk, terms: string[], phrases: string[]): number {
  const text = chunk.text.toLowerCase();
  const heading = `${chunk.sectionTitle ?? ''} ${(chunk.headingPath ?? []).join(' ')}`.toLowerCase();
  let score = 0;
  for (const phrase of phrases) {
    if (text.includes(phrase)) score += 5;
    if (heading.includes(phrase)) score += 8;
  }
  for (const term of terms) {
    const matches = text.match(new RegExp(`\\b${escapeRegex(term)}`, 'g'))?.length ?? 0;
    score += Math.min(matches, 6);
    if (heading.includes(term)) score += 4;
  }
  return score / Math.sqrt(Math.max(chunk.wordCount, 50) / 100);
}

async function lexicalSearch(sourceIds: string[], query: string, limit: number): Promise<RetrievedChunk[]> {
  const all = (await Promise.all(sourceIds.map(id => getSourceChunks(id)))).flat();
  const terms = tokenize(query);
  if (terms.length === 0) return all.slice(0, limit).map(chunk => ({ chunk, score: 0 }));

  const phrases: string[] = [];
  for (let size = 3; size >= 2; size -= 1) {
    for (let i = 0; i + size <= terms.length; i += 1) phrases.push(terms.slice(i, i + size).join(' '));
  }

  return all
    .map(chunk => ({ chunk, score: lexicalScore(chunk, terms, phrases) }))
    .filter(h => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
