import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSseData } from '../sse';
import { chunkTimedSegments, chunkTextByWords, formatTimestamp, formatChunkLabel, type TimedSegment } from '../source-chunks';
import { toPgVector } from '../embeddings';

function streamOf(parts: Array<string | Uint8Array>): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(typeof p === 'string' ? enc.encode(p) : p);
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<string[]> {
  const out: string[] = [];
  for await (const d of readSseData(stream)) out.push(d);
  return out;
}

test('SSE parser joins events split across reads', async () => {
  const events = await collect(streamOf(['data: {"a":', '1}\n', '\ndata: [DONE]\n\n']));
  assert.deepEqual(events, ['{"a":1}', '[DONE]']);
});

test('SSE parser keeps multi-byte characters split across reads', async () => {
  const bytes = new TextEncoder().encode('data: héllo ✓\n\n');
  const cut = bytes.indexOf(0xe2); // first byte of ✓
  const events = await collect(streamOf([bytes.slice(0, cut + 1), bytes.slice(cut + 1)]));
  assert.deepEqual(events, ['héllo ✓']);
});

test('SSE parser handles CRLF, comments and a trailing event without blank line', async () => {
  const events = await collect(streamOf([': keep-alive\r\n\r\ndata: one\r\n\r\ndata: two']));
  assert.deepEqual(events, ['one', 'two']);
});

test('formatTimestamp', () => {
  assert.equal(formatTimestamp(0), '0:00');
  assert.equal(formatTimestamp(65), '1:05');
  assert.equal(formatTimestamp(3725), '1:02:05');
});

function fakeSegments(count: number, secondsEach = 4): TimedSegment[] {
  return Array.from({ length: count }, (_, i) => ({
    start: i * secondsEach,
    duration: secondsEach,
    text: `This is sentence number ${i} about neural networks and gradient descent.`,
  }));
}

test('chunkTimedSegments produces ordered, timed chunks covering the whole video', () => {
  const segments = fakeSegments(300);
  const chunks = chunkTimedSegments('src', segments, { documentTitle: 'Video' });
  assert.ok(chunks.length > 3);
  chunks.forEach((c, i) => {
    assert.equal(c.chunkIndex, i);
    assert.ok(typeof c.startSeconds === 'number' && typeof c.endSeconds === 'number');
    assert.ok(c.endSeconds! > c.startSeconds!);
  });
  for (let i = 1; i < chunks.length; i += 1) assert.ok(chunks[i].startSeconds! >= chunks[i - 1].startSeconds!);
  assert.equal(chunks[0].startSeconds, 0);
  assert.ok(chunks[chunks.length - 1].endSeconds! >= segments[segments.length - 1].start);
});

test('chunkTimedSegments starts a new chunk at a chapter boundary and labels it', () => {
  const segments = fakeSegments(120);
  const chunks = chunkTimedSegments('src', segments, {
    documentTitle: 'Video',
    chapters: [
      { title: 'Intro', start: 0 },
      { title: 'Backprop', start: 200 },
    ],
  });
  const backprop = chunks.find(c => c.sectionTitle === 'Backprop');
  assert.ok(backprop, 'a chunk is labelled with the second chapter');
  assert.ok(Math.abs(backprop!.startSeconds! - 200) <= 4);
  assert.match(formatChunkLabel(backprop!), /Time 3:20/);
});

test('chunkTextByWords overlaps and covers text', () => {
  const text = Array.from({ length: 2000 }, (_, i) => `w${i}`).join(' ');
  const chunks = chunkTextByWords('s', text, { wordsPerChunk: 500, overlapWords: 50 });
  assert.ok(chunks.length >= 4);
  assert.ok(chunks[chunks.length - 1].text.endsWith('w1999'));
});

test('toPgVector formats a pgvector literal', () => {
  assert.equal(toPgVector([0.5, -1, NaN]), '[0.5000000,-1.0000000,0]');
});

test('chunkTimedSegments never emits an overlap-only chunk at a chapter boundary', () => {
  // A chapter starts right after a flush: the carried overlap must be dropped.
  const segments = fakeSegments(60, 2);
  const chunks = chunkTimedSegments('src', segments, {
    documentTitle: 'Video',
    wordsPerChunk: 100,
    overlapWords: 30,
    chapters: [
      { title: 'A', start: 0 },
      { title: 'B', start: 60 },
    ],
  });
  for (const c of chunks) assert.ok(c.wordCount >= 30, `chunk ${c.chunkIndex} has only ${c.wordCount} words`);
  const firstB = chunks.findIndex(c => c.sectionTitle === 'B');
  assert.ok(firstB > 0);
  assert.equal(chunks[firstB].startSeconds, 60, 'chapter B starts exactly at its boundary, no carried overlap');
});
