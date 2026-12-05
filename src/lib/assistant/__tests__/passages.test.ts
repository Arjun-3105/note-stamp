import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteToPlainText, numberPassages } from '../passages';
import { needsRewrite, toModelMessages } from '../conversation';
import type { SourceChunk } from '@/lib/source-chunks';
import type { ChatMessage } from '@/lib/db/chat-sessions';

function chunk(sourceId: string, chunkIndex: number, extra: Partial<SourceChunk> = {}): SourceChunk {
  return {
    id: `${sourceId}-${chunkIndex}`,
    sourceId,
    chunkIndex,
    text: `Passage ${chunkIndex} of ${sourceId}. `.repeat(30),
    wordCount: 150,
    ...extra,
  } as SourceChunk;
}

test('numberPassages orders hits by source then chunk and numbers them from 1', () => {
  const hits = [chunk('a', 7), chunk('b', 2), chunk('a', 3)].map(c => ({ chunk: c }));
  const titles = new Map([['a', 'Alpha'], ['b', 'Beta']]);
  const { content, citations } = numberPassages(hits, titles, true);

  assert.deepEqual(
    citations.map(c => [c.n, c.sourceId, c.chunkIndex]),
    [[1, 'a', 3], [2, 'a', 7], [3, 'b', 2]]
  );
  assert.equal(citations[2].sourceTitle, 'Beta');
  assert.ok(content.startsWith('SOURCE PASSAGES'));
  assert.ok(content.includes('[1] Source: "Alpha"'));
  assert.ok(content.includes('[3] Source: "Beta"'));
  // Snippets are short previews, not the whole passage.
  assert.ok(citations[0].snippet!.length <= 221);
});

test('numberPassages carries page and time locators into citations', () => {
  const hits = [
    { chunk: chunk('v', 4, { startSeconds: 245, endSeconds: 300 }) },
    { chunk: chunk('v', 9, { pageStart: 3, pageEnd: 4, headingPath: ['Intro', 'Scope'] }) },
  ];
  const { citations, content } = numberPassages(hits, new Map([['v', 'Video']]), false);
  assert.equal(citations[0].startSeconds, 245);
  assert.equal(citations[1].pageStart, 3);
  assert.equal(citations[1].sectionTitle, 'Scope');
  assert.ok(content.includes('Time 4:05'));
  assert.ok(!content.includes('Source: "Video"'), 'single-source context omits the source title');
});

test('numberPassages with no hits tells the model the source lacks coverage', () => {
  const { content, citations } = numberPassages([], new Map(), false);
  assert.equal(citations.length, 0);
  assert.match(content, /none matched/i);
});

test('noteToPlainText flattens HTML notes', () => {
  assert.equal(noteToPlainText('<h1>Title</h1><p>One &nbsp;two</p><ul><li>three</li></ul>'), 'Title\nOne two\nthree');
});

test('noteToPlainText flattens Tiptap and BlockNote JSON without splitting words', () => {
  const tiptap = JSON.stringify({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Mito' }, { type: 'text', text: 'chondria', marks: [{ type: 'bold' }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'make ATP.' }] },
    ],
  });
  assert.equal(noteToPlainText(tiptap), 'Mitochondria\nmake ATP.');

  const blocknote = JSON.stringify([
    { type: 'heading', content: [{ type: 'text', text: 'Cells' }], children: [] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Nucleus' }], children: [{ type: 'paragraph', content: [{ type: 'text', text: 'holds DNA' }] }] },
  ]);
  assert.equal(noteToPlainText(blocknote), 'Cells\nNucleus\nholds DNA');
});

const msg = (role: 'user' | 'assistant', content: string): ChatMessage => ({
  role,
  content,
  timestamp: new Date().toISOString(),
  mode: 'teacher',
  inputType: 'text',
});

test('needsRewrite only rewrites follow-ups that depend on the conversation', () => {
  const history = [msg('user', 'What is photosynthesis?'), msg('assistant', 'It is…')];
  assert.equal(needsRewrite('Why does it need light?', history), true);
  assert.equal(needsRewrite('example?', history), true);
  assert.equal(needsRewrite('Explain the Calvin cycle in detail with its three phases', history), false);
  assert.equal(needsRewrite('Why does it need light?', []), false, 'no history, nothing to resolve');
});

test('toModelMessages drops empty turns and caps long ones', () => {
  const out = toModelMessages([msg('user', 'hi'), msg('assistant', ''), msg('assistant', 'x'.repeat(5000))]);
  assert.equal(out.length, 2);
  assert.equal(out[1].role, 'assistant');
  assert.ok(out[1].content.length <= 2001);
});
