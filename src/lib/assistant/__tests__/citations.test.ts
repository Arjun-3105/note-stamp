import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTimestamp,
  splitTextWithCitations,
  parseCitations,
  linkifyCitations,
  citationChipText,
} from '../../citations';
import type { StreamCitation } from '../stream-protocol';

const refs: StreamCitation[] = [
  { n: 1, label: 'Section: Intro | Page 2 | Chunk 1', sourceId: 's1', chunkIndex: 0, pageStart: 2, pageEnd: 2 },
  { n: 2, label: 'Time 4:05 | Chunk 3', sourceId: 's1', chunkIndex: 2, startSeconds: 245, snippet: 'gradient' },
  { n: 3, label: 'Chunk 9', sourceId: 's2', sourceTitle: 'Other', chunkIndex: 8 },
];

test('parseTimestamp handles m:ss and h:mm:ss', () => {
  assert.equal(parseTimestamp('4:05'), 245);
  assert.equal(parseTimestamp('1:02:03'), 3723);
  assert.equal(parseTimestamp(' 0:59 '), 59);
  assert.equal(parseTimestamp('4:75'), undefined);
  assert.equal(parseTimestamp('abc'), undefined);
});

test('numbered citations resolve against refs', () => {
  const parts = splitTextWithCitations('Neurons fire [1]. Weights update [2][3].', refs);
  const cites = parts.filter(p => p.type === 'citation').map(p => (p.content as { n?: number }).n);
  assert.deepEqual(cites, [1, 2, 3]);
  const two = parseCitations('see [2]', refs)[0];
  assert.equal(two.timeSeconds, 245);
  assert.equal(two.chunkIndex, 2);
  assert.equal(two.snippet, 'gradient');
});

test('comma lists and unknown numbers', () => {
  assert.deepEqual(parseCitations('x [1, 3] y', refs).map(c => c.n), [1, 3]);
  // [7] is not in the list: stays as text
  const parts = splitTextWithCitations('array index [7] here', refs);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].type, 'text');
});

test('numbers without refs are not citations', () => {
  assert.equal(parseCitations('arr[0] and [1]').length, 0);
});

test('legacy labels still parse, including time', () => {
  const [c] = parseCitations('As shown [Section: Core | Page 3-5 | Chunk 4].');
  assert.equal(c.sectionTitle, 'Core');
  assert.equal(c.pageStart, 3);
  assert.equal(c.pageEnd, 5);
  assert.equal(c.chunkIndex, 3);
  const [t] = parseCitations('At [Time 1:02:03 | Chunk 2] the speaker…');
  assert.equal(t.timeSeconds, 3723);
  const [bare] = parseCitations('jump to [12:34]');
  assert.equal(bare.timeSeconds, 754);
});

test('markdown links and arbitrary brackets are left alone', () => {
  assert.equal(parseCitations('[docs](https://x.y) and [note to self]').length, 0);
});

test('linkify produces one markdown pass with cite anchors', () => {
  const { markdown, citations } = linkifyCitations('A [1]. B [Time 0:30 | Chunk 1].', refs);
  assert.equal(markdown, 'A [1](#cite-0). B [0:30](#cite-1).');
  assert.equal(citations.length, 2);
  assert.equal(citationChipText({ label: '', pageStart: 3, pageEnd: 4 }), 'p.3-4');
});
