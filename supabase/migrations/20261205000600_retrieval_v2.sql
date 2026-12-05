-- Retrieval v2
--
-- 1. Exact vector search inside the caller's sources. The old query let the
--    planner use the global HNSW index and filter afterwards; HNSW only looks
--    at ~ef_search (40) nearest rows in the WHOLE table, so with many users a
--    source's own chunks were mostly filtered away and recall collapsed.
--    Materializing the per-source candidate set first makes the scan exact.
--    Per-source sets are small (hundreds to a few thousand chunks), so an
--    exact cosine scan costs a few milliseconds.
-- 2. Only compare vectors from a compatible embedding model
--    (p_embedding_models). Vectors from different models are meaningless to
--    compare.
-- 3. Full-text arm uses OR semantics. websearch_to_tsquery ANDs every word,
--    so a natural question ("how does a process differ from a thread")
--    matched nothing; ts_rank_cd still rewards chunks that match more terms.

CREATE INDEX IF NOT EXISTS idx_source_chunks_source_model
  ON public.source_chunks ("sourceId", "embeddingModel");

DROP FUNCTION IF EXISTS public.match_source_chunks(TEXT[], TEXT, vector, INT, INT);

CREATE OR REPLACE FUNCTION public.match_source_chunks(
  p_source_ids        TEXT[],
  p_query_text        TEXT,
  p_query_embedding   vector(1536) DEFAULT NULL,
  p_match_count       INT DEFAULT 12,
  p_rrf_k             INT DEFAULT 50,
  p_embedding_models  TEXT[] DEFAULT NULL
)
RETURNS TABLE (
  id UUID, "sourceId" TEXT, "chunkIndex" INT, text TEXT, "wordCount" INT,
  "pageStart" INT, "pageEnd" INT, "sectionTitle" TEXT, "headingPath" JSONB,
  "startSeconds" DOUBLE PRECISION, "endSeconds" DOUBLE PRECISION,
  score DOUBLE PRECISION, "vectorRank" INT, "textRank" INT
)
LANGUAGE sql STABLE
AS $$
  WITH q AS (
    SELECT CASE
             WHEN numnode(plainto_tsquery('english', coalesce(p_query_text, ''))) = 0 THEN NULL
             ELSE to_tsquery('english', replace(plainto_tsquery('english', coalesce(p_query_text, ''))::text, ' & ', ' | '))
           END AS tsq
  ),
  text_hits AS (
    SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.fts, q.tsq, 1) DESC)::INT AS rnk
    FROM public.source_chunks c, q
    WHERE q.tsq IS NOT NULL AND c."sourceId" = ANY(p_source_ids) AND c.fts @@ q.tsq
    ORDER BY ts_rank_cd(c.fts, q.tsq, 1) DESC
    LIMIT p_match_count * 4
  ),
  candidates AS MATERIALIZED (
    SELECT c.id, c.embedding
    FROM public.source_chunks c
    WHERE p_query_embedding IS NOT NULL
      AND c."sourceId" = ANY(p_source_ids)
      AND c.embedding IS NOT NULL
      AND (p_embedding_models IS NULL OR c."embeddingModel" = ANY(p_embedding_models))
  ),
  vector_hits AS (
    SELECT v.id, row_number() OVER (ORDER BY v.embedding <=> p_query_embedding)::INT AS rnk
    FROM candidates v
    ORDER BY v.embedding <=> p_query_embedding
    LIMIT p_match_count * 4
  ),
  fused AS (
    SELECT coalesce(v.id, t.id) AS id,
           coalesce(1.0 / (p_rrf_k + v.rnk), 0) + coalesce(1.0 / (p_rrf_k + t.rnk), 0) AS score,
           v.rnk AS vrank, t.rnk AS trank
    FROM vector_hits v FULL OUTER JOIN text_hits t ON v.id = t.id
  )
  SELECT c.id, c."sourceId", c."chunkIndex", c.text, c."wordCount",
         c."pageStart", c."pageEnd", c."sectionTitle", c."headingPath",
         c."startSeconds", c."endSeconds",
         f.score::DOUBLE PRECISION, f.vrank, f.trank
  FROM fused f JOIN public.source_chunks c ON c.id = f.id
  ORDER BY f.score DESC
  LIMIT p_match_count;
$$;
