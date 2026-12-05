/**
 * Optional cross-encoder reranking of retrieved passages.
 *
 * Hybrid search (vectors + full-text, fused with RRF) is good at recall; a
 * cross-encoder that reads the query and each passage together is much
 * better at precision. Retrieval over-fetches candidates, then this module
 * reorders them.
 *
 * RERANK_PROVIDER = cohere | jina | none. Unset: cohere when COHERE_API_KEY
 * is set, else jina when JINA_API_KEY is set, else off. Any failure or a
 * timeout (RERANK_TIMEOUT_MS, default 3000) returns null and the caller keeps
 * the fused order, so reranking can never break an answer.
 */

interface RerankProvider {
  name: 'cohere' | 'jina';
  url: string;
  model: string;
  key: string;
}

function resolve(): RerankProvider | null {
  const requested = (process.env.RERANK_PROVIDER || '').toLowerCase();
  if (requested === 'none') return null;
  const cohere = process.env.COHERE_API_KEY?.trim();
  const jina = process.env.JINA_API_KEY?.trim();
  if ((requested === 'cohere' || !requested) && cohere) {
    return { name: 'cohere', url: 'https://api.cohere.com/v2/rerank', model: process.env.RERANK_MODEL || 'rerank-v3.5', key: cohere };
  }
  if ((requested === 'jina' || !requested) && jina) {
    return { name: 'jina', url: 'https://api.jina.ai/v1/rerank', model: process.env.RERANK_MODEL || 'jina-reranker-v2-base-multilingual', key: jina };
  }
  return null;
}

export function rerankEnabled(): boolean {
  return resolve() !== null;
}

const MAX_DOC_CHARS = 4_000;

/**
 * Returns candidate indexes with relevance scores, best first, or null when
 * reranking is off or failed.
 */
export async function rerank(query: string, documents: string[], topN: number): Promise<Array<{ index: number; score: number }> | null> {
  const provider = resolve();
  if (!provider || documents.length < 2 || !query.trim()) return null;
  try {
    const res = await fetch(provider.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${provider.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: provider.model,
        query: query.slice(0, 2_000),
        documents: documents.map(d => d.slice(0, MAX_DOC_CHARS)),
        top_n: Math.min(topN, documents.length),
      }),
      signal: AbortSignal.timeout(Number(process.env.RERANK_TIMEOUT_MS) || 3_000),
    });
    if (!res.ok) {
      console.warn(`[rerank] ${provider.name} ${res.status}; keeping fused order`);
      return null;
    }
    const data = (await res.json()) as { results?: Array<{ index: number; relevance_score: number }> };
    const results = (data.results ?? [])
      .filter(r => Number.isInteger(r.index) && r.index >= 0 && r.index < documents.length)
      .map(r => ({ index: r.index, score: Number(r.relevance_score) || 0 }));
    return results.length ? results.sort((a, b) => b.score - a.score) : null;
  } catch (err) {
    console.warn('[rerank] failed; keeping fused order:', err instanceof Error ? err.message : err);
    return null;
  }
}
