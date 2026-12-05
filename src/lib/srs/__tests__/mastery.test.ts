import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ratingForScore, scheduleMastery, previousToCard } from '../mastery';
import { Rating, State } from '../fsrs';

const NOW = new Date('2026-12-05T10:00:00Z');

test('ratingForScore maps score bands to FSRS grades', () => {
  assert.equal(ratingForScore(0.95), Rating.Easy);
  assert.equal(ratingForScore(0.7), Rating.Good);
  assert.equal(ratingForScore(0.5), Rating.Hard);
  assert.equal(ratingForScore(0.1), Rating.Again);
});

test('first signal creates real FSRS state', () => {
  const r = scheduleMastery(null, 0.9, NOW);
  assert.ok(r.fsrs.reps === 1);
  assert.ok(r.fsrs.difficulty !== null && r.fsrs.difficulty > 0);
  assert.ok(r.fsrs.due && new Date(r.fsrs.due) > NOW);
  assert.ok(r.masteryScore > 0.5 && r.masteryScore <= 1);
});

test('repeated good signals grow stability and mastery; a failure lowers mastery', () => {
  let prev = null as null | Parameters<typeof scheduleMastery>[0];
  let t = NOW;
  let last = scheduleMastery(prev, 0.8, t);
  for (let i = 0; i < 4; i++) {
    prev = { ...last.fsrs, masteryScore: last.masteryScore, lastReviewed: t.toISOString() };
    t = new Date(last.fsrs.due!);
    const next = scheduleMastery(prev, 0.8, t);
    assert.ok(next.fsrs.stability >= last.fsrs.stability, 'stability should not shrink on success');
    last = next;
  }
  assert.ok(last.fsrs.reps === 5);
  const failed = scheduleMastery({ ...last.fsrs, masteryScore: last.masteryScore, lastReviewed: t.toISOString() }, 0.1, new Date(last.fsrs.due!));
  assert.ok(failed.masteryScore < last.masteryScore);
  assert.equal(failed.fsrs.lapses, last.fsrs.lapses + 1);
});

test('legacy rows without FSRS columns are approximated', () => {
  const card = previousToCard({ masteryScore: 0.8, stability: 5, lastReviewed: '2026-11-30T10:00:00Z' }, NOW);
  assert.equal(card.state, State.Review);
  assert.equal(card.reps, 1);
  assert.ok(card.difficulty >= 1 && card.difficulty <= 10);
});
