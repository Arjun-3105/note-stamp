/**
 * Pure FSRS helpers on top of ts-fsrs. No database access here, so this file
 * is fully unit-testable.
 */
import { createHash } from 'crypto';
import { fsrs, createEmptyCard, Rating, State, type Card, type Grade, type FSRS } from 'ts-fsrs';
import { stripCloze } from '@/lib/srs/cloze';

export { Rating, State };
export type { Grade };

/** A review_cards row as stored in Postgres (camelCase columns). */
export interface ReviewCardRow {
  id: string;
  userId: string;
  sourceId: string;
  workspaceId: string | null;
  cardKey: string;
  front: string;
  back: string;
  extra: Record<string, unknown> | null;
  chunkIndex: number | null;
  pageStart: number | null;
  startSeconds: number | null;
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  learningSteps: number;
  reps: number;
  lapses: number;
  state: number;
  lastReview: string | null;
  suspended: boolean;
  createdAt: string;
}

export type FsrsFields = Pick<
  ReviewCardRow,
  'due' | 'stability' | 'difficulty' | 'elapsedDays' | 'scheduledDays' | 'learningSteps' | 'reps' | 'lapses' | 'state' | 'lastReview'
>;

let scheduler: FSRS | null = null;
let schedulerRetention = 0;

export function retentionTarget(): number {
  const raw = Number(process.env.SRS_RETENTION);
  return Number.isFinite(raw) && raw > 0.7 && raw < 0.99 ? raw : 0.9;
}

export function getScheduler(): FSRS {
  const retention = retentionTarget();
  if (!scheduler || schedulerRetention !== retention) {
    scheduler = fsrs({ enable_fuzz: true, request_retention: retention });
    schedulerRetention = retention;
  }
  return scheduler;
}

export function rowToCard(row: FsrsFields): Card {
  return {
    due: new Date(row.due),
    stability: Number(row.stability) || 0,
    difficulty: Number(row.difficulty) || 0,
    elapsed_days: Number(row.elapsedDays) || 0,
    scheduled_days: Number(row.scheduledDays) || 0,
    learning_steps: Number(row.learningSteps) || 0,
    reps: Number(row.reps) || 0,
    lapses: Number(row.lapses) || 0,
    state: (Number(row.state) || 0) as State,
    last_review: row.lastReview ? new Date(row.lastReview) : undefined,
  };
}

export function cardToFields(card: Card): FsrsFields {
  return {
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: Math.round(card.elapsed_days),
    scheduledDays: Math.round(card.scheduled_days),
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state,
    lastReview: card.last_review ? card.last_review.toISOString() : null,
  };
}

export function newCardFields(now = new Date()): FsrsFields {
  return cardToFields(createEmptyCard(now));
}

export function isGrade(value: number): value is Grade {
  return value === Rating.Again || value === Rating.Hard || value === Rating.Good || value === Rating.Easy;
}

/** Apply a rating. Returns the new FSRS fields. */
export function schedule(row: FsrsFields, rating: Grade, now = new Date()): FsrsFields {
  const result = getScheduler().next(rowToCard(row), now, rating);
  return cardToFields(result.card);
}

/** Milliseconds until the card would be due again for each rating. */
export function previewIntervals(row: FsrsFields, now = new Date()): Record<1 | 2 | 3 | 4, number> {
  const preview = getScheduler().repeat(rowToCard(row), now);
  const out = {} as Record<1 | 2 | 3 | 4, number>;
  for (const rating of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as const) {
    out[rating as 1 | 2 | 3 | 4] = Math.max(0, preview[rating].card.due.getTime() - now.getTime());
  }
  return out;
}

export { formatInterval } from '@/lib/srs/format';

/**
 * Stable identity for a card across regenerations: hash of the normalised
 * prompt text. Re-generating a deck keeps the review history of any card
 * whose question did not change.
 */
export function cardKeyFor(front: string): string {
  const normalised = stripCloze(front)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return createHash('sha256').update(normalised).digest('hex').slice(0, 32);
}

/**
 * Order a set of candidate cards into a study queue:
 *   1. learning / relearning cards that are due (most overdue first)
 *   2. review cards that are due (most overdue first)
 *   3. new cards (oldest first), at most `newLimit`
 */
export function orderQueue<T extends Pick<ReviewCardRow, 'state' | 'due' | 'createdAt' | 'suspended'>>(
  rows: T[],
  now: Date,
  newLimit: number
): T[] {
  const nowMs = now.getTime();
  const active = rows.filter(r => !r.suspended);
  const byDue = (a: T, b: T) => new Date(a.due).getTime() - new Date(b.due).getTime();

  const learning = active
    .filter(r => (r.state === State.Learning || r.state === State.Relearning) && new Date(r.due).getTime() <= nowMs)
    .sort(byDue);
  const review = active
    .filter(r => r.state === State.Review && new Date(r.due).getTime() <= nowMs)
    .sort(byDue);
  const fresh = active
    .filter(r => r.state === State.New)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(0, Math.max(0, newLimit));

  return [...learning, ...review, ...fresh];
}
