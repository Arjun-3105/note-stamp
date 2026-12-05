-- ============================================================================
-- Spaced repetition + mastery follow-up (additive, idempotent).
--
-- 1. concept_mastery keeps real FSRS card state, so each quiz / practice
--    result advances the same scheduler instead of re-deriving a card from
--    masteryScore every time. All columns are nullable or defaulted: rows
--    written before this migration keep working and are upgraded on their
--    next update.
-- 2. Indexes for the review queue / deck / stats queries in src/lib/srs.
-- ============================================================================

ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS difficulty      DOUBLE PRECISION;
ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS reps            INT NOT NULL DEFAULT 0;
ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS lapses          INT NOT NULL DEFAULT 0;
ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS state           INT NOT NULL DEFAULT 0;
ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS due             TIMESTAMPTZ;
ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS "elapsedDays"   INT NOT NULL DEFAULT 0;
ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS "scheduledDays" INT NOT NULL DEFAULT 0;
ALTER TABLE public.concept_mastery ADD COLUMN IF NOT EXISTS "learningSteps" INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_concept_mastery_student_workspace
  ON public.concept_mastery ("studentId", "workspaceId");

-- Deck / scoped queue lookups (review_cards filtered by source or workspace).
CREATE INDEX IF NOT EXISTS idx_review_cards_user_source
  ON public.review_cards ("userId", "sourceId");
CREATE INDEX IF NOT EXISTS idx_review_cards_user_workspace
  ON public.review_cards ("userId", "workspaceId");

-- Per-card history and "new cards introduced today" counting.
CREATE INDEX IF NOT EXISTS idx_review_logs_card
  ON public.review_logs ("cardId", "reviewedAt");
CREATE INDEX IF NOT EXISTS idx_review_logs_user_state
  ON public.review_logs ("userId", state, "reviewedAt");

-- A review log must never outlive the card it belongs to. NOT VALID: enforced
-- for new rows without failing on any orphans already present.
DO $$ BEGIN
  ALTER TABLE public.review_logs
    ADD CONSTRAINT review_logs_card_fk
    FOREIGN KEY ("cardId") REFERENCES public.review_cards (id) ON DELETE CASCADE NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
