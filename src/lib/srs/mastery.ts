/**
 * Pure FSRS scheduling for concept mastery. A concept is treated as one FSRS
 * card; each graded signal (quiz score, practice marks, sandbox tests) is one
 * review. No database access here, so it is unit-testable.
 */
import { createEmptyCard, Rating, State, type Card, type Grade } from 'ts-fsrs';
import { getScheduler } from '@/lib/srs/fsrs';

/** FSRS state persisted on concept_mastery (see migration 20261205000400_srs). */
export interface MasteryFsrsState {
  stability: number;
  difficulty: number | null;
  reps: number;
  lapses: number;
  state: number;
  due: string | null;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
}

export interface PreviousMastery extends Partial<MasteryFsrsState> {
  masteryScore: number;
  stability: number;
  lastReviewed: string;
}

/** Days of stability that count as "fully retained" when blending into masteryScore. */
const STABILITY_REFERENCE_DAYS = 30;

export function ratingForScore(rawScore: number): Grade {
  if (rawScore >= 0.85) return Rating.Easy;
  if (rawScore >= 0.65) return Rating.Good;
  if (rawScore >= 0.45) return Rating.Hard;
  return Rating.Again;
}

export const RATING_NAME: Record<number, string> = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };

/**
 * Rebuild the FSRS card for a concept. Rows written after the migration carry
 * real state; older rows only have stability + masteryScore, so approximate.
 */
export function previousToCard(prev: PreviousMastery | null, now: Date): Card {
  if (!prev) return createEmptyCard(now);
  const last = new Date(prev.lastReviewed);
  const lastReview = Number.isNaN(last.getTime()) ? now : last;
  const hasRealState = typeof prev.difficulty === 'number' && prev.difficulty > 0 && (prev.reps ?? 0) > 0;
  if (hasRealState) {
    return {
      due: prev.due ? new Date(prev.due) : lastReview,
      stability: Math.max(0.1, Number(prev.stability) || 0.1),
      difficulty: Number(prev.difficulty),
      elapsed_days: prev.elapsedDays ?? 0,
      scheduled_days: prev.scheduledDays ?? 0,
      learning_steps: prev.learningSteps ?? 0,
      reps: prev.reps ?? 1,
      lapses: prev.lapses ?? 0,
      state: (prev.state ?? State.Review) as State,
      last_review: lastReview,
    };
  }
  return {
    ...createEmptyCard(now),
    stability: Math.max(0.1, Number(prev.stability) || 0.1),
    difficulty: Math.max(1, Math.min(10, (1 - prev.masteryScore) * 10)),
    due: lastReview,
    last_review: lastReview,
    reps: 1,
    lapses: 0,
    state: prev.masteryScore >= 0.75 ? State.Review : State.Learning,
  };
}

export interface MasteryUpdate {
  masteryScore: number;
  rating: Grade;
  fsrs: MasteryFsrsState;
}

export function scheduleMastery(prev: PreviousMastery | null, rawScore: number, now = new Date()): MasteryUpdate {
  const score = Math.min(1, Math.max(0, Number(rawScore) || 0));
  const rating = ratingForScore(score);
  const card = previousToCard(prev, now);
  const next = getScheduler().next(card, now, rating).card;
  const retention = Math.min(1, next.stability / STABILITY_REFERENCE_DAYS);
  // Recent performance dominates; long-term stability lifts the score over time.
  const masteryScore = Math.min(1, Math.max(0, score * 0.6 + retention * 0.4));
  return {
    masteryScore,
    rating,
    fsrs: {
      stability: next.stability,
      difficulty: next.difficulty,
      reps: next.reps,
      lapses: next.lapses,
      state: next.state,
      due: next.due.toISOString(),
      elapsedDays: next.elapsed_days,
      scheduledDays: next.scheduled_days,
      learningSteps: next.learning_steps,
    },
  };
}
