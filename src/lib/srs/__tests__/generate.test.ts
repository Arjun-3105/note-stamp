import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupChunksForCoverage, normaliseCards, sampleGroup, cardTarget, MAX_GROUPS } from '@/lib/srs/generate';
import type { SourceChunk } from '@/lib/source-chunks';

const chunk = (i: number, chars: number): SourceChunk => ({
  id: `s:${i}`,
  sourceId: 's',
  chunkIndex: i,
  text: 'x'.repeat(chars),
  wordCount: Math.round(chars / 6),
});

test('small sources are one group', () => {
  const groups = groupChunksForCoverage([chunk(0, 5000), chunk(1, 5000)]);
  assert.equal(groups.length, 1);
});

test('large sources split into at most MAX_GROUPS groups that cover every chunk in order', () => {
  const chunks = Array.from({ length: 200 }, (_, i) => chunk(i, 3000)); // 600k chars
  const groups = groupChunksForCoverage(chunks);
  assert.equal(groups.length, MAX_GROUPS);
  const flat = groups.flat().map(c => c.chunkIndex);
  assert.deepEqual(flat, chunks.map(c => c.chunkIndex), 'reading order and full coverage');
  // the last group is not starved
  assert.ok(groups[groups.length - 1].length >= 20);
});

test('sampleGroup keeps whole, evenly spaced chunks within the budget', () => {
  const group = Array.from({ length: 40 }, (_, i) => chunk(i, 3000));
  const sampled = sampleGroup(group, 24_000);
  const total = sampled.reduce((n, c) => n + c.text.length, 0);
  assert.ok(total <= 24_000);
  assert.ok(sampled.length >= 7);
  assert.ok(sampled[sampled.length - 1].chunkIndex > 30, 'reaches the end of the group');
});

test('normaliseCards drops ungrounded, invalid and duplicate cards', () => {
  const allowed = new Set([3, 4]);
  const cards = normaliseCards(
    [
      { type: 'basic', front: 'Why does X happen?', back: 'Because Y.', chunk: 3 },
      { type: 'basic', front: 'why does x happen', back: 'dup', chunk: 4 }, // duplicate by key
      { type: 'basic', front: 'Made up?', back: 'Yes', chunk: 99 }, // chunk not shown to model
      { type: 'basic', front: 'No chunk?', back: 'Yes' },
      { type: 'basic', front: 'No answer?', back: '', chunk: 3 },
      { type: 'cloze', front: 'Claims cloze without deletion', chunk: 3 },
      { type: 'cloze', front: 'The {{c1::cache}} stores results.', back: '', chunk: '4' },
      { front: 'A {{c1::cloze}} without a type field.', chunk: 4 },
      null,
      'garbage',
    ],
    allowed
  );
  assert.deepEqual(
    cards.map(c => [c.type, c.chunkIndex]),
    [
      ['basic', 3],
      ['cloze', 4],
      ['cloze', 4],
    ]
  );
});

test('card targets scale with source size', () => {
  assert.equal(cardTarget(3000, 1, 'entire'), 6);
  assert.equal(cardTarget(20_000, 1, 'entire'), 12);
  assert.equal(cardTarget(600_000, 6, 'entire'), 36);
  assert.equal(cardTarget(600_000, 1, 'chunk'), 5);
});
