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
      if (attempt >= 2) throw err;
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

/** Embed a search query. Returns null when embeddings are unavailable or fail. */
export async function embedQuery(text: string): Promise<number[] | null> {
  try {
    const provider = await resolveProvider();
    if (!provider || !text.trim()) return null;
    const [vector] = await embedBatch(provider, [text], 'query');
    return vector ?? null;
  } catch (err) {
    console.warn('[embeddings] query embedding failed, using full-text only:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** pgvector accepts the JSON-ish literal "[1,2,3]". */
export function toPgVector(vector: number[]): string {
  return `[${vector.map(v => (Number.isFinite(v) ? v.toFixed(7) : '0')).join(',')}]`;
}
