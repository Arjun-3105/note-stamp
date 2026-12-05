-- ============================================================================
-- LearnLoop core platform migration (2026-12-05)
--
-- Moves every piece of source content and learner state off the local
-- filesystem and into Postgres, adds hybrid (vector + full-text) retrieval,
-- server-held quiz answer keys, FSRS review state, chat messages, and the
-- columns needed for a real, auditable credential mint.
--
-- Safe to run on top of scripts/setup-db.sql. Every statement is idempotent.
-- Run it in the Supabase SQL editor or with `supabase db push`.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ----------------------------------------------------------------------------
-- 1. Source content
-- ----------------------------------------------------------------------------

-- Full normalized text of a source (replaces data/transcripts/<id>.txt).
CREATE TABLE IF NOT EXISTS public.source_documents (
  "sourceId"  TEXT PRIMARY KEY,
  "userId"    TEXT NOT NULL,
  content     TEXT NOT NULL,
  "charCount" INT  NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- PDF pages (replaces data/source-pages/<id>.jsonl).
CREATE TABLE IF NOT EXISTS public.source_pages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "sourceId"   TEXT NOT NULL,
  "pageNumber" INT  NOT NULL,
  text         TEXT NOT NULL,
  CONSTRAINT unique_source_page UNIQUE ("sourceId", "pageNumber")
);

-- Chunks gain ownership, structure, timing and a full-text index.
ALTER TABLE public.source_chunks ADD COLUMN IF NOT EXISTS "userId"         TEXT;
ALTER TABLE public.source_chunks ADD COLUMN IF NOT EXISTS "workspaceId"    TEXT;
ALTER TABLE public.source_chunks ADD COLUMN IF NOT EXISTS "headingPath"    JSONB;
ALTER TABLE public.source_chunks ADD COLUMN IF NOT EXISTS "startSeconds"   DOUBLE PRECISION;
ALTER TABLE public.source_chunks ADD COLUMN IF NOT EXISTS "endSeconds"     DOUBLE PRECISION;
ALTER TABLE public.source_chunks ADD COLUMN IF NOT EXISTS "embeddingModel" TEXT;
ALTER TABLE public.source_chunks ADD COLUMN IF NOT EXISTS fts tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce("sectionTitle", '')), 'A') ||
    setweight(to_tsvector('english', coalesce(text, '')), 'B')
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_source_chunks_fts       ON public.source_chunks USING gin (fts);
CREATE INDEX IF NOT EXISTS idx_source_chunks_workspace ON public.source_chunks ("workspaceId");
-- HNSW works on an empty table and needs no training, unlike ivfflat.
DROP INDEX IF EXISTS public.idx_source_chunks_embedding;
CREATE INDEX IF NOT EXISTS idx_source_chunks_embedding_hnsw
  ON public.source_chunks USING hnsw (embedding vector_cosine_ops);

-- Cached generated artifacts per source: study guide, roadmaps, prereq maps.
-- Replaces data/roadmaps/*.json.
CREATE TABLE IF NOT EXISTS public.source_artifacts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "sourceId"  TEXT NOT NULL,
  kind        TEXT NOT NULL,
  key         TEXT NOT NULL DEFAULT 'default',
  data        JSONB NOT NULL,
  model       TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_source_artifact UNIQUE ("sourceId", kind, key)
);

-- Sources: ingestion diagnostics.
ALTER TABLE public.sources ADD COLUMN IF NOT EXISTS "errorMessage" TEXT;
ALTER TABLE public.sources ADD COLUMN IF NOT EXISTS "updatedAt"    TIMESTAMPTZ DEFAULT now();
CREATE INDEX IF NOT EXISTS idx_sources_workspace_hash ON public.sources ("workspaceId", "inputHash");

-- ----------------------------------------------------------------------------
-- 2. Learner state
-- ----------------------------------------------------------------------------

-- Reading progress (replaces data/progress/<user>/<source>.json).
CREATE TABLE IF NOT EXISTS public.user_progress (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId"           TEXT NOT NULL,
  "workspaceId"      TEXT NOT NULL,
  "sourceId"         TEXT NOT NULL,
  "completedChunks"  INT[]  NOT NULL DEFAULT '{}',
  "completedPages"   INT[]  NOT NULL DEFAULT '{}',
  "completedTopics"  TEXT[] NOT NULL DEFAULT '{}',
  "totalChunks"      INT,
  "totalPages"       INT,
  "totalTopics"      INT,
  "updatedAt"        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_user_source_progress UNIQUE ("userId", "sourceId")
);
CREATE INDEX IF NOT EXISTS idx_user_progress_workspace ON public.user_progress ("userId", "workspaceId");

-- Spaced repetition cards with FSRS state (ts-fsrs Card fields).
CREATE TABLE IF NOT EXISTS public.review_cards (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId"           TEXT NOT NULL,
  "sourceId"         TEXT NOT NULL,
  "workspaceId"      TEXT,
  "cardKey"          TEXT NOT NULL,
  front              TEXT NOT NULL,
  back               TEXT NOT NULL,
  extra              JSONB,
  "chunkIndex"       INT,
  "pageStart"        INT,
  "startSeconds"     DOUBLE PRECISION,
  due                TIMESTAMPTZ NOT NULL DEFAULT now(),
  stability          DOUBLE PRECISION NOT NULL DEFAULT 0,
  difficulty         DOUBLE PRECISION NOT NULL DEFAULT 0,
  "elapsedDays"      INT NOT NULL DEFAULT 0,
  "scheduledDays"    INT NOT NULL DEFAULT 0,
  "learningSteps"    INT NOT NULL DEFAULT 0,
  reps               INT NOT NULL DEFAULT 0,
  lapses             INT NOT NULL DEFAULT 0,
  state              INT NOT NULL DEFAULT 0,
  "lastReview"       TIMESTAMPTZ,
  suspended          BOOLEAN NOT NULL DEFAULT false,
  "createdAt"        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT unique_review_card UNIQUE ("userId", "sourceId", "cardKey")
);
CREATE INDEX IF NOT EXISTS idx_review_cards_due ON public.review_cards ("userId", suspended, due);

CREATE TABLE IF NOT EXISTS public.review_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "cardId"        UUID NOT NULL,
  "userId"        TEXT NOT NULL,
  rating          INT  NOT NULL,
  state           INT  NOT NULL,
  "elapsedDays"   INT  NOT NULL DEFAULT 0,
  "scheduledDays" INT  NOT NULL DEFAULT 0,
  "durationMs"    INT,
  "reviewedAt"    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_review_logs_user ON public.review_logs ("userId", "reviewedAt");

-- One row per chat message; replaces read-modify-write on chat_sessions.messages.
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "sessionId"  TEXT NOT NULL,
  "userId"     TEXT NOT NULL,
  role         TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content      TEXT NOT NULL,
  mode         TEXT,
  citations    JSONB,
  "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON public.chat_messages ("sessionId", "createdAt");

-- ----------------------------------------------------------------------------
-- 3. Assessment integrity
-- ----------------------------------------------------------------------------

-- Generated quizzes. The answer key never leaves the server.
CREATE TABLE IF NOT EXISTS public.quizzes (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId"       TEXT NOT NULL,
  "sourceId"     TEXT NOT NULL,
  "workspaceId"  TEXT,
  topic          TEXT,
  questions      JSONB NOT NULL,          -- includes correctIndex + explanation
  assignment     JSONB,
  "isCoding"     BOOLEAN NOT NULL DEFAULT false,
  status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'submitted', 'expired')),
  "attemptId"    TEXT,
  "expiresAt"    TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '6 hours'),
  "createdAt"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "submittedAt"  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_quizzes_user_source ON public.quizzes ("userId", "sourceId", "createdAt");

-- Server-side record of a repo assessment, so the quiz can trust it.
CREATE TABLE IF NOT EXISTS public.repo_assessments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId"     TEXT NOT NULL,
  "quizId"     TEXT,
  "repoUrl"    TEXT NOT NULL,
  "commitSha"  TEXT,
  score        INT NOT NULL,
  passed       BOOLEAN NOT NULL,
  result       JSONB NOT NULL,
  "createdAt"  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_repo_assessments_quiz ON public.repo_assessments ("userId", "quizId");

ALTER TABLE public.quiz_attempts ADD COLUMN IF NOT EXISTS "quizId" TEXT;
CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_taken ON public.quiz_attempts ("userId", "takenAt" DESC);

-- ----------------------------------------------------------------------------
-- 4. Credentials
-- ----------------------------------------------------------------------------

ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "mintStatus"      TEXT NOT NULL DEFAULT 'none';
ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "mintError"       TEXT;
ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "walletAddress"   TEXT;
ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "chainId"         INT;
ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "contractAddress" TEXT;
ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "credentialHash"  TEXT;
ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "mintRequestedAt" TIMESTAMPTZ;
ALTER TABLE public.badges ADD COLUMN IF NOT EXISTS "revokedAt"       TIMESTAMPTZ;
DO $$ BEGIN
  ALTER TABLE public.badges ADD CONSTRAINT badges_mint_status_check
    CHECK ("mintStatus" IN ('none', 'pending', 'submitted', 'minted', 'failed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- Mark rows minted by the old fake path so they are not shown as on-chain.
UPDATE public.badges SET "mintStatus" = 'minted' WHERE "mintStatus" = 'none' AND "txHash" ~ '^0x[0-9a-f]{64}$' AND "tokenId" !~ '-';
UPDATE public.badges SET "tokenId" = NULL, "txHash" = NULL, "mintedAt" = NULL
  WHERE "tokenId" ~ '^[0-9]{13}-[0-9]+$';  -- fabricated by the old simulated mint

-- Wallet ownership proof (sign-in-with-Ethereum style nonce).
CREATE TABLE IF NOT EXISTS public.wallet_nonces (
  "userId"    TEXT PRIMARY KEY,
  nonce       TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL
);
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS "walletVerifiedAt" TIMESTAMPTZ;

-- Concept mastery: key per workspace so the same concept id in two
-- workspaces cannot collide.
ALTER TABLE public.concept_mastery DROP CONSTRAINT IF EXISTS unique_student_concept;
DO $$ BEGIN
  ALTER TABLE public.concept_mastery ADD CONSTRAINT unique_student_workspace_concept
    UNIQUE ("studentId", "workspaceId", "conceptId");
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ----------------------------------------------------------------------------
-- 5. Hybrid retrieval
--    Reciprocal Rank Fusion of pgvector cosine similarity and Postgres
--    full-text rank. Works with full-text only when no embedding is passed.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.match_source_chunks(
  p_source_ids      TEXT[],
  p_query_text      TEXT,
  p_query_embedding vector(1536) DEFAULT NULL,
  p_match_count     INT DEFAULT 12,
  p_rrf_k           INT DEFAULT 50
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
    SELECT websearch_to_tsquery('english', coalesce(p_query_text, '')) AS tsq
  ),
  text_hits AS (
    SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.fts, q.tsq) DESC)::INT AS rnk
    FROM public.source_chunks c, q
    WHERE c."sourceId" = ANY(p_source_ids) AND c.fts @@ q.tsq
    ORDER BY ts_rank_cd(c.fts, q.tsq) DESC
    LIMIT p_match_count * 4
  ),
  vector_hits AS (
    SELECT c.id, row_number() OVER (ORDER BY c.embedding <=> p_query_embedding)::INT AS rnk
    FROM public.source_chunks c
    WHERE p_query_embedding IS NOT NULL
      AND c."sourceId" = ANY(p_source_ids)
      AND c.embedding IS NOT NULL
    ORDER BY c.embedding <=> p_query_embedding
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

-- ----------------------------------------------------------------------------
-- 6. Row-level security
--    The app talks to Postgres only with the service-role key, which bypasses
--    RLS. Enabling RLS with no policies makes the public anon key useless
--    against these tables, which closes the PostgREST hole.
-- ----------------------------------------------------------------------------
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','workspaces','sources','source_chunks','source_documents','source_pages',
    'source_artifacts','notes','flashcard_sets','quiz_attempts','quizzes','repo_assessments',
    'badges','usage_log','chat_sessions','chat_messages','sandbox_traces','math_attempts',
    'concept_mastery','user_progress','review_cards','review_logs','wallet_nonces'
  ] LOOP
    EXECUTE format('ALTER TABLE IF EXISTS public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
