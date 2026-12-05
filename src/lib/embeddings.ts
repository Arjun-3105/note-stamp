/**
 * Text embeddings for retrieval.
 *
 * Providers (pick with EMBEDDINGS_PROVIDER, default "openrouter"):
 *   openrouter  OpenRouter /api/v1/embeddings  (default model openai/text-embedding-3-small)
 *   openai      OpenAI /v1/embeddings           (default model text-embedding-3-small)
 *   gemini      Gemini batchEmbedContents       (default model gemini-embedding-001)
 *   none        disable embeddings (full-text search only)
 *
 * Every provider is asked for EMBEDDING_DIMENSIONS (1536) so vectors fit the
 * `source_chunks.embedding vector(1536)` column. When no provider is usable
 * this module returns null and retrieval falls back to Postgres full-text.
 *
 * Model consistency: each chunk stores the model id that embedded it
 * ("provider:model"). A query must be embedded by the same model FAMILY
 * (e.g. text-embedding-3-small via OpenRouter or OpenAI is the same space),
 * otherwise cosine similarity is noise. embedQuery(text, storedModel) picks a
 * provider that can produce that family, and retrieval only compares vectors
 * from compatible ids (see compatibleModelIds).
 */
import { getEffectiveApiKeys } from '@/lib/ai';

export const EMBEDDING_DIMENSIONS = 1536;
const BATCH_SIZE = 64;
const MAX_INPUT_CHARS = 24_000;
const TIMEOUT_MS = 30_000;

type Provider = 'openrouter' | 'openai' | 'gemini' | 'none';

interface ResolvedProvider {
  provider: Exclude<Provider, 'none'>;
  model: string;
  key: string;
}

async function resolveProvider(): Promise<ResolvedProvider | null> {
  const requested = (process.env.EMBEDDINGS_PROVIDER || 'openrouter').toLowerCase() as Provider;
  if (requested === 'none') return null;

  if (requested === 'openai') {
    const key = process.env.OPENAI_API_KEY?.trim();
    return key ? { provider: 'openai', model: process.env.EMBEDDINGS_MODEL || 'text-embedding-3-small', key } : null;
  }

  const keys = await getEffectiveApiKeys();
  if (requested === 'gemini') {
    return keys.geminiKey
      ? { provider: 'gemini', model: process.env.EMBEDDINGS_MODEL || 'gemini-embedding-001', key: keys.geminiKey }
      : null;
  }

  if (keys.openRouterKey) {
    return {
      provider: 'openrouter',
      model: process.env.EMBEDDINGS_MODEL || 'openai/text-embedding-3-small',
      key: keys.openRouterKey,
    };
  }
  // Fall back to Gemini when only a Gemini key exists.
  return keys.geminiKey ? { provider: 'gemini', model: 'gemini-embedding-001', key: keys.geminiKey } : null;
}

/** "openrouter:openai/text-embedding-3-small" → "text-embedding-3-small". */
export function modelFamily(modelId: string): string {
  const model = modelId.includes(':') ? modelId.slice(modelId.indexOf(':') + 1) : modelId;
  return model.replace(/^(openai|google)\//, '');
}

/** Every stored model id whose vectors live in the same space as `modelId`. */
export function compatibleModelIds(modelId: string): string[] {
  const family = modelFamily(modelId);
  const ids = new Set<string>([modelId]);
  if (family.startsWith('text-embedding-')) {
    ids.add(`openrouter:openai/${family}`);
    ids.add(`openai:${family}`);
  } else if (family.startsWith('gemini-embedding') || family.startsWith('text-embedding-00')) {
    ids.add(`gemini:${family}`);
    ids.add(`openrouter:google/${family}`);
  }
  return [...ids];
}

/** A provider that can embed with the given stored model id, if a key for one exists. */
async function resolveProviderFor(modelId: string): Promise<ResolvedProvider | null> {
  const family = modelFamily(modelId);
  const keys = await getEffectiveApiKeys();
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const options: ResolvedProvider[] = [];
  for (const id of compatibleModelIds(modelId)) {
    const provider = id.slice(0, id.indexOf(':'));
    const model = id.slice(id.indexOf(':') + 1);
    if (provider === 'openrouter' && keys.openRouterKey) options.push({ provider: 'openrouter', model, key: keys.openRouterKey });
    if (provider === 'openai' && openaiKey) options.push({ provider: 'openai', model, key: openaiKey });
    if (provider === 'gemini' && keys.geminiKey) options.push({ provider: 'gemini', model: family, key: keys.geminiKey });
  }
  // Prefer the exact provider that embedded the documents.
  const exact = options.find(o => `${o.provider}:${o.model}` === modelId);
  return exact ?? options[0] ?? null;
}

function normalize(vector: number[]): number[] {
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map(v => v / norm);
}

async function embedOpenAICompatible(url: string, p: ResolvedProvider, inputs: string[]): Promise<number[][]> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${p.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: p.model, input: inputs, dimensions: EMBEDDING_DIMENSIONS, encoding_format: 'float' }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Embeddings ${p.provider} ${response.status}: ${(await response.text().catch(() => '')).slice(0, 200)}`);
  }
  const data = await response.json();
  const rows: Array<{ index: number; embedding: number[] }> = data?.data || [];
  if (rows.length !== inputs.length) throw new Error(`Embeddings ${p.provider} returned ${rows.length}/${inputs.length} vectors`);
  return rows.sort((a, b) => a.index - b.index).map(r => r.embedding);
}

async function embedGemini(p: ResolvedProvider, inputs: string[], taskType: string): Promise<number[][]> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${p.model}:batchEmbedContents`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': p.key },
      body: JSON.stringify({
        requests: inputs.map(text => ({
          model: `models/${p.model}`,
          content: { parts: [{ text }] },
          taskType,
          outputDimensionality: EMBEDDING_DIMENSIONS,
        })),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }
  );
  if (!response.ok) {
    throw new Error(`Embeddings gemini ${response.status}: ${(await response.text().catch(() => '')).slice(0, 200)}`);
  }
  const data = await response.json();
  const vectors: number[][] = (data?.embeddings || []).map((e: { values: number[] }) => e.values);
  if (vectors.length !== inputs.length) throw new Error('Embeddings gemini returned the wrong number of vectors');
  // Truncated Gemini vectors are not unit length; cosine search needs them to be.
  return vectors.map(normalize);
}

/** 4xx other than 408/429 will fail the same way again; do not retry them. */
function isRetryable(err: unknown): boolean {
  const status = Number(String(err instanceof Error ? err.message : err).match(/ (\d{3}):/)?.[1]);
  return !status || status === 408 || status === 429 || status >= 500;
}

async function embedBatch(p: ResolvedProvider, inputs: string[], kind: 'document' | 'query'): Promise<number[][]> {
  const clipped = inputs.map(t => (t.length > MAX_INPUT_CHARS ? t.slice(0, MAX_INPUT_CHARS) : t));
  for (let attempt = 0; ; attempt += 1) {
    try {
      if (p.provider === 'gemini') {
        return await embedGemini(p, clipped, kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT');
      }
      const url = p.provider === 'openai' ? 'https://api.openai.com/v1/embeddings' : 'https://openrouter.ai/api/v1/embeddings';
      return await embedOpenAICompatible(url, p, clipped);
    } catch (err) {
      if (attempt >= 2 || !isRetryable(err)) throw err;
      await new Promise(r => setTimeout(r, 600 * 2 ** attempt));
    }
  }
}

export interface EmbeddingResult {
  vectors: number[][];
  model: string;
}

/**
 * Embed document texts. Returns null when embeddings are not configured.
 * Throws only on provider errors, which callers should treat as non-fatal.
 */
export async function embedDocuments(texts: string[]): Promise<EmbeddingResult | null> {
  if (texts.length === 0) return { vectors: [], model: '' };
  const provider = await resolveProvider();
  if (!provider) return null;

  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    vectors.push(...(await embedBatch(provider, texts.slice(i, i + BATCH_SIZE), 'document')));
  }
  return { vectors, model: `${provider.provider}:${provider.model}` };
}

export interface QueryEmbedding {
  vector: number[];
  model: string;
}

/* Small LRU for query vectors: follow-ups, retries and quiz/flashcard
 * generation re-embed the same strings constantly. */
const QUERY_CACHE_MAX = 500;
const QUERY_CACHE_TTL_MS = 30 * 60_000;
const queryCache = new Map<string, { value: QueryEmbedding; at: number }>();

function cacheGet(key: string): QueryEmbedding | null {
  const hit = queryCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > QUERY_CACHE_TTL_MS) {
    queryCache.delete(key);
    return null;
  }
  queryCache.delete(key); // refresh recency
  queryCache.set(key, hit);
  return hit.value;
}

function cacheSet(key: string, value: QueryEmbedding) {
  queryCache.set(key, { value, at: Date.now() });
  while (queryCache.size > QUERY_CACHE_MAX) queryCache.delete(queryCache.keys().next().value as string);
}

/**
 * Embed a search query. With `targetModel` (the model that embedded the
 * chunks being searched), the query is embedded in that same vector space or
 * not at all. Returns null when embeddings are unavailable or fail; callers
 * then use full-text search only.
 */
export async function embedQuery(text: string, targetModel?: string | null): Promise<QueryEmbedding | null> {
  const query = text.trim().replace(/\s+/g, ' ');
  if (!query) return null;
  try {
    const provider = targetModel ? await resolveProviderFor(targetModel) : await resolveProvider();
    if (!provider) {
      if (targetModel) console.warn(`[embeddings] no key can embed queries for ${targetModel}; using full-text only`);
      return null;
    }
    const model = `${provider.provider}:${provider.model}`;
    const key = `${modelFamily(model)}\n${query}`;
    const cached = cacheGet(key);
    if (cached) return cached;
    const [vector] = await embedBatch(provider, [query], 'query');
    if (!vector) return null;
    const value = { vector, model };
    cacheSet(key, value);
    return value;
  } catch (err) {
    console.warn('[embeddings] query embedding failed, using full-text only:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Text sent to the embedding model for a chunk: title and heading path, then the passage. */
export function chunkEmbeddingText(chunk: { text: string; headingPath?: string[]; sectionTitle?: string }, title: string): string {
  const path = chunk.headingPath?.length ? chunk.headingPath.filter(p => p !== title).join(' > ') : chunk.sectionTitle;
  return `${title}${path && path !== title ? ` > ${path}` : ''}\n\n${chunk.text}`;
}

/** pgvector accepts the JSON-ish literal "[1,2,3]". */
export function toPgVector(vector: number[]): string {
  return `[${vector.map(v => (Number.isFinite(v) ? v.toFixed(7) : '0')).join(',')}]`;
}
