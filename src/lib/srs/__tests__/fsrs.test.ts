import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cardKeyFor,
  cardToFields,
  formatInterval,
  newCardFields,
  orderQueue,
  previewIntervals,
  rowToCard,
  schedule,
  Rating,
  State,
  type FsrsFields,
} from '@/lib/srs/fsrs';
import { isCloze, parseCloze, renderClozeBack, renderClozeFront, stripCloze } from '@/lib/srs/cloze';
import { startOfDay } from '@/lib/srs/service';

const T0 = new Date('2026-12-01T09:00:00.000Z');
const minutes = (n: number) => n * 60_000;
const days = (n: number) => n * 86_400_000;

test('row <-> card mapping round-trips every FSRS field', () => {
  const row: FsrsFields = {
    due: '2026-12-03T10:00:00.000Z',
    stability: 4.25,
    difficulty: 5.5,
    elapsedDays: 2,
    scheduledDays: 3,
    learningSteps: 1,
    reps: 7,
    lapses: 1,
    state: State.Review,
    lastReview: '2026-11-30T10:00:00.000Z',
  };
  const card = rowToCard(row);
  assert.equal(card.due.toISOString(), row.due);
  assert.equal(card.learning_steps, 1);
  assert.equal(card.state, State.Review);
  assert.equal(card.last_review?.toISOString(), row.lastReview);
  assert.deepEqual(cardToFields(card), row);
});

test('new card fields start in the New state with zero reps', () => {
  const f = newCardFields(T0);
  assert.equal(f.state, State.New);
  assert.equal(f.reps, 0);
  assert.equal(f.lastReview, null);
});

test('scheduling progresses new -> learning -> review', () => {
  let card = newCardFields(T0);
  card = schedule(card, Rating.Good, T0);
  assert.equal(card.state, State.Learning, 'first Good on a new card enters learning');
  assert.equal(card.reps, 1);
  assert.ok(new Date(card.due).getTime() - T0.getTime() < days(1), 'learning step is short');

  const t1 = new Date(card.due);
  card = schedule(card, Rating.Good, t1);
  assert.equal(card.state, State.Review, 'graduates to review');
  assert.ok(new Date(card.due).getTime() - t1.getTime() >= days(1), 'review interval is at least a day');
});

test('Easy on a new card skips straight to review with a longer interval than Good', () => {
  const fresh = newCardFields(T0);
  const p = previewIntervals(fresh, T0);
  assert.ok(p[4] > p[3], 'Easy > Good');
  assert.ok(p[3] >= p[2], 'Good >= Hard');
  assert.ok(p[2] >= p[1], 'Hard >= Again');
  const easy = schedule(fresh, Rating.Easy, T0);
  assert.equal(easy.state, State.Review);
});

test('a lapse moves a review card to relearning and counts the lapse', () => {
  let card = schedule(newCardFields(T0), Rating.Easy, T0);
  const t1 = new Date(card.due);
  card = schedule(card, Rating.Again, t1);
  assert.equal(card.state, State.Relearning);
  assert.equal(card.lapses, 1);
  assert.ok(new Date(card.due).getTime() - t1.getTime() < days(1));
});

test('queue order: learning, then due reviews (most overdue first), then capped new cards', () => {
  const now = new Date('2026-12-05T12:00:00.000Z');
  const mk = (id: string, state: number, dueOffsetMs: number, createdAt = '2026-11-01T00:00:00.000Z', suspended = false) => ({
    id,
    state,
    due: new Date(now.getTime() + dueOffsetMs).toISOString(),
    createdAt,
    suspended,
  });
  const rows = [
    mk('new-b', State.New, 0, '2026-11-02T00:00:00.000Z'),
    mk('review-late', State.Review, -days(1)),
    mk('review-later', State.Review, -days(3)),
    mk('review-future', State.Review, days(2)),
    mk('learn', State.Learning, -minutes(5)),
    mk('new-a', State.New, 0, '2026-11-01T00:00:00.000Z'),
    mk('new-c', State.New, 0, '2026-11-03T00:00:00.000Z'),
    mk('suspended', State.Review, -days(9), undefined, true),
    mk('relearn-future', State.Relearning, minutes(10)),
  ];
  const ids = orderQueue(rows, now, 2).map(r => r.id);
  assert.deepEqual(ids, ['learn', 'review-later', 'review-late', 'new-a', 'new-b']);
});

test('cardKey is stable across whitespace, case, punctuation and cloze markup', () => {
  const a = cardKeyFor('What does  useMemo cache?');
  const b = cardKeyFor('what does usememo cache');
  assert.equal(a, b);
  assert.equal(cardKeyFor('The {{c1::mitochondria}} makes ATP.'), cardKeyFor('The mitochondria makes ATP'));
  assert.notEqual(a, cardKeyFor('What does useCallback cache?'));
  assert.equal(a.length, 32);
});

test('cloze parsing and rendering', () => {
  const text = 'The {{c1::mitochondria}} produces {{c2::ATP::energy molecule}}.';
  assert.equal(isCloze(text), true);
  assert.equal(isCloze('plain question?'), false);
  assert.deepEqual(parseCloze(text), [
    { index: 1, answer: 'mitochondria', hint: undefined },
    { index: 2, answer: 'ATP', hint: 'energy molecule' },
  ]);
  assert.equal(renderClozeFront(text), 'The […] produces [energy molecule].');
  assert.equal(renderClozeBack(text), 'The **mitochondria** produces **ATP**.');
  assert.equal(stripCloze(text), 'The mitochondria produces ATP.');
});

test('interval labels', () => {
  assert.equal(formatInterval(30_000), '<1m');
  assert.equal(formatInterval(minutes(10)), '10m');
  assert.equal(formatInterval(minutes(180)), '3h');
  assert.equal(formatInterval(days(4)), '4d');
  assert.equal(formatInterval(days(63)), '2.1mo');
});

test('startOfDay honours the client timezone offset', () => {
  // 02:00 UTC is still the previous day in New York (UTC-5 => offset 300).
  const now = new Date('2026-12-05T02:00:00.000Z');
  assert.equal(startOfDay(now, 0).toISOString(), '2026-12-05T00:00:00.000Z');
  assert.equal(startOfDay(now, 300).toISOString(), '2026-12-04T05:00:00.000Z');
  // India (UTC+5:30 => offset -330)
  assert.equal(startOfDay(now, -330).toISOString(), '2026-12-04T18:30:00.000Z');
});
