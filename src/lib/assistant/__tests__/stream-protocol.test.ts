import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEventParser, encodeEvent, readChatStream, type ChatStreamEvent } from '../stream-protocol';

const events: ChatStreamEvent[] = [
  { type: 'meta', sessionId: 'sess', citations: [{ n: 1, label: 'Chunk 1', sourceId: 's', chunkIndex: 0 }] },
  { type: 'token', text: 'Héllo ' },
  { type: 'token', text: 'wörld 🌍\nnext line' },
  { type: 'done', messageId: 'm1' },
];

test('parser handles events split at arbitrary points', () => {
  const wire = events.map(encodeEvent).join('');
  for (const size of [1, 3, 7, 64]) {
    const parser = createEventParser();
    const out: ChatStreamEvent[] = [];
    for (let i = 0; i < wire.length; i += size) out.push(...parser.push(wire.slice(i, i + size)));
    out.push(...parser.flush());
    assert.deepEqual(out, events);
  }
});

test('parser ignores blank and malformed lines and flushes a final line', () => {
  const parser = createEventParser();
  const out = [...parser.push('\n{oops}\n{"type":"unknown"}\n{"type":"token","text":"a"}')];
  assert.equal(out.length, 0);
  assert.deepEqual(parser.flush(), [{ type: 'token', text: 'a' }]);
});

test('readChatStream reassembles content across split UTF-8 bytes', async () => {
  const bytes = new TextEncoder().encode(events.map(encodeEvent).join(''));
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // 5-byte slices split the multi-byte characters
      for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.slice(i, i + 5));
      controller.close();
    },
  });
  const tokens: string[] = [];
  const result = await readChatStream(body, { onToken: t => tokens.push(t) });
  assert.equal(result.content, 'Héllo wörld 🌍\nnext line');
  assert.equal(result.sessionId, 'sess');
  assert.equal(result.messageId, 'm1');
  assert.equal(result.citations.length, 1);
  assert.deepEqual(tokens, ['Héllo ', 'wörld 🌍\nnext line']);
});

test('readChatStream surfaces error events', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(encodeEvent({ type: 'error', message: 'nope', code: 'X' })));
      c.close();
    },
  });
  const result = await readChatStream(body);
  assert.deepEqual(result.error, { message: 'nope', code: 'X' });
});
