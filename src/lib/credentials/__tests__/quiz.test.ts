import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CERT_THRESHOLD,
  finalScore,
  gradeQuiz,
  sanitizeAssignment,
  sanitizeQuestions,
  shuffleQuestion,
  toPublicQuestions,
} from '../quiz';

const q = (over: Partial<Record<string, unknown>> = {}) => ({
  question: 'What does a hash map do best?',
  options: ['Constant-time lookup', 'Sorting', 'Compression', 'Encryption'],
  correctIndex: 0,
  explanation: 'Average O(1) lookup.',
  ...over,
});

/** Deterministic rng that replays a fixed sequence. */
function seq(values: number[]) {
  let i = 0;
  return () => values[i++ % values.length];
}

test('shuffleQuestion keeps the correct option attached to its index', () => {
  const [base] = sanitizeQuestions([q({ correctIndex: 2 })]);
  for (const values of [[0], [0.99], [0.3, 0.7, 0.1], [0.5, 0.5, 0.5]]) {
    const shuffled = shuffleQuestion(base, seq(values));
    assert.equal(shuffled.options[shuffled.correctIndex], 'Compression');
    assert.deepEqual([...shuffled.options].sort(), [...base.options].sort());
  }
});

test('shuffleQuestion with rng=0 produces a known permutation', () => {
  const [base] = sanitizeQuestions([q({ correctIndex: 0 })]);
  // Fisher-Yates with j=0 each step: [0,1,2,3] -> swap(3,0) -> swap(2,0) -> swap(1,0) = [1,2,3,0]
  const shuffled = shuffleQuestion(base, () => 0);
  assert.deepEqual(shuffled.options, ['Sorting', 'Compression', 'Encryption', 'Constant-time lookup']);
  assert.equal(shuffled.correctIndex, 3);
});

test('sanitizeQuestions drops malformed, duplicate and non-distinct questions', () => {
  const out = sanitizeQuestions([
    q(),
    q(), // duplicate text
    q({ question: 'What does a HASH map do best??' }), // duplicate after normalising
    q({ question: 'short' }), // too short
    q({ question: 'Which option repeats here?', options: ['a', 'A', 'b', 'c'] }),
    q({ question: 'Only three options given?', options: ['a', 'b', 'c'] }),
    q({ question: 'Index is out of range here?', correctIndex: 4 }),
    q({ question: 'Index given as a string here?', correctIndex: '1' }),
  ]);
  assert.deepEqual(out.map(x => x.id), ['q1', 'q2']);
  assert.equal(out[1].correctIndex, 1);
});

test('toPublicQuestions never exposes the answer key', () => {
  const pub = toPublicQuestions(sanitizeQuestions([q()]));
  for (const item of pub) {
    assert.ok(!('correctIndex' in item));
    assert.ok(!('explanation' in item));
  }
});

test('gradeQuiz grades against the stored key and ignores bad answers', () => {
  const qs = sanitizeQuestions([
    q(),
    q({ question: 'Second question text here?', correctIndex: 1 }),
    q({ question: 'Third question text here?', correctIndex: 3 }),
    q({ question: 'Fourth question text here?', correctIndex: 2 }),
  ]);
  const r = gradeQuiz(qs, { q1: 0, q2: 1, q3: '3', q4: 9, extra: 0 });
  assert.equal(r.correct, 2);
  assert.equal(r.total, 4);
  assert.equal(r.theoryScore, 50);
  assert.equal(r.results[2].userAnswer, -1, 'string answers are rejected');
  assert.equal(r.results[3].userAnswer, -1, 'out-of-range answers are rejected');
  assert.equal(gradeQuiz([], {}).theoryScore, 0);
});

test('finalScore: theory-only topics use the theory score', () => {
  assert.deepEqual(finalScore(85, false, null), { score: 85, gate: 'not_required' });
});

test('finalScore: coding topics without a passing practical stay below the threshold', () => {
  const missing = finalScore(100, true, null);
  assert.equal(missing.gate, 'missing');
  assert.ok(missing.score < CERT_THRESHOLD);

  const failed = finalScore(100, true, { passed: false, score: 100 });
  assert.equal(failed.gate, 'failed');
  assert.ok(failed.score < CERT_THRESHOLD);
});

test('finalScore: a passing practical blends 70/30', () => {
  assert.deepEqual(finalScore(90, true, { passed: true, score: 80 }), { score: 87, gate: 'passed' });
  assert.deepEqual(finalScore(90, true, { passed: true, score: 500 }), { score: 93, gate: 'passed' });
});

test('sanitizeAssignment requires a title and at least one requirement', () => {
  assert.equal(sanitizeAssignment(null), null);
  assert.equal(sanitizeAssignment({ title: 'X', requirements: [] }), null);
  const ok = sanitizeAssignment({ title: 'Todo API', requirements: ['CRUD endpoints'] });
  assert.equal(ok?.track, 'fullstack');
  assert.deepEqual(ok?.checkpoints, []);
});
