import test from 'node:test';
import assert from 'node:assert/strict';
import { chunkTextByWords, chunkSections, chunkPages } from '../source-chunks';
import { splitBlocks, splitSentences, packUnits, blockToUnits } from '../ingestion/chunker';
import { extractSectionsFromMarkdown, normalizeStructuredText } from '../ingestion/structured-text';
import { assertVideoLength, assertWordBudget, LIMITS, formatDuration } from '../ingestion/limits';
import { IngestError } from '../ingestion/errors';
import { modelFamily, compatibleModelIds, chunkEmbeddingText } from '../embeddings';
import { dropNearDuplicates } from '../retrieval';

const sentence = (i: number) => `Sentence number ${i} explains one idea about caching and memory in plain words.`;
const prose = (n: number, from = 0) => Array.from({ length: n }, (_, i) => sentence(from + i)).join(' ');

test('splitBlocks keeps a fenced code block whole, blank lines included', () => {
  const text = 'Intro paragraph.\n\n```python\ndef f():\n\n    # not a heading\n    return 1\n```\n\nAfter.';
  const blocks = splitBlocks(text);
  assert.equal(blocks.length, 3);
  assert.ok(blocks[1].startsWith('```python') && blocks[1].endsWith('```'));
  assert.ok(blocks[1].includes('\n\n    # not a heading'));
});

test('splitSentences avoids common abbreviation breaks', () => {
  const s = splitSentences('Use a cache, e.g. Redis. It is fast. Dr. Smith agrees.');
  assert.deepEqual(s, ['Use a cache, e.g. Redis.', 'It is fast.', 'Dr. Smith agrees.']);
});

test('prose chunks end on sentence boundaries and respect the target', () => {
  const chunks = chunkTextByWords('s', prose(200), { wordsPerChunk: 200, overlapWords: 30 });
  assert.ok(chunks.length >= 5);
  for (const c of chunks) {
    assert.ok(/\.$/.test(c.text), `chunk ${c.chunkIndex} should end with a full sentence`);
    assert.ok(c.wordCount <= 300, `chunk ${c.chunkIndex} too big: ${c.wordCount}`);
  }
  // Overlap is whole sentences: chunk 2 starts with a sentence from chunk 1.
  const firstOfSecond = chunks[1].text.split('. ')[0];
  assert.ok(chunks[0].text.includes(firstOfSecond));
});

test('code blocks are never cut mid-line and keep their fences', () => {
  const code = '```js\n' + Array.from({ length: 300 }, (_, i) => `const value${i} = compute(${i}, other);`).join('\n') + '\n```';
  const chunks = chunkTextByWords('s', `Intro text here.\n\n${code}`, { wordsPerChunk: 200 });
  const codeChunks = chunks.filter(c => c.text.includes('const value'));
  assert.ok(codeChunks.length > 1);
  for (const c of codeChunks) {
    const fences = c.text.match(/```/g) ?? [];
    assert.equal(fences.length % 2, 0, 'fences stay balanced');
    assert.ok(!/const value\d+ = compute\(\d+,$/m.test(c.text), 'no line cut in half');
  }
});

test('tiny sections are merged instead of becoming scraps, headings kept inline', () => {
  const sections = [
    { heading: 'Doc', text: 'Short intro about the topic.' },
    { heading: 'Install', headingPath: ['Doc', 'Install'], text: 'Run npm install to set it up.' },
    { heading: 'Usage', headingPath: ['Doc', 'Usage'], text: prose(20) },
  ];
  const chunks = chunkSections('s', sections, { documentTitle: 'Doc', wordsPerChunk: 380 });
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].text.includes('## Install'));
  assert.ok(chunks[0].text.includes('## Usage'));
});

test('large sections start new chunks and no overlap crosses a section', () => {
  const sections = [
    { heading: 'A', headingPath: ['A'], text: prose(60, 0) },
    { heading: 'B', headingPath: ['B'], text: prose(60, 1000) },
  ];
  const chunks = chunkSections('s', sections, { wordsPerChunk: 380 });
  const bStart = chunks.find(c => c.text.includes('## B'))!;
  assert.ok(bStart.text.startsWith('## B'), 'B starts clean');
  assert.deepEqual(bStart.headingPath, ['B']);
});

test('PDF pages: wrapped lines are unwrapped, huge paragraphs split, page ranges exact', () => {
  const wrapped = prose(150).replace(/ /g, (m, i) => (i % 60 === 0 ? '\n' : m));
  const chunks = chunkPages('s', [
    { pageNumber: 1, text: wrapped },
    { pageNumber: 2, text: prose(20, 500) },
  ]);
  assert.ok(chunks.length >= 4, 'one 2000-word paragraph is split');
  assert.ok(chunks.every(c => c.wordCount <= 600));
  assert.ok(!chunks[0].text.includes('\n'), 'line wraps removed');
  assert.equal(chunks[chunks.length - 1].pageEnd, 2);
  assert.equal(chunks[0].pageStart, 1);
});

test('a short tail merges into the previous chunk', () => {
  const units = [...blockToUnits(prose(30), 1000), ...blockToUnits('Tiny tail.', 1000)];
  const packed = packUnits(units, { target: 300, overlap: 0 });
  assert.ok(packed[packed.length - 1].text.endsWith('Tiny tail.'));
  assert.ok(packed.every(p => p.words >= 10));
});

test('markdown sections: # inside code is not a heading; nested heading paths', () => {
  const md = '# Guide\n\nIntro.\n\n## Setup\n\n```bash\n# install deps\nnpm i\n```\n\n### Linux\n\nUse apt.';
  const sections = extractSectionsFromMarkdown(md, 'Title');
  const setup = sections.find(s => s.heading === 'Setup')!;
  assert.ok(setup.text.includes('# install deps'));
  const linux = sections.find(s => s.heading === 'Linux')!;
  assert.deepEqual(linux.headingPath, ['Title', 'Guide', 'Setup', 'Linux']);
});

test('normalizeStructuredText leaves code untouched', () => {
  const out = normalizeStructuredText('Text <b>bold</b>\n\n```ts\nif (a < b && c > d)  {\n    x();\n}\n```');
  assert.ok(out.includes('if (a < b && c > d)  {\n    x();'));
  assert.ok(out.startsWith('Text bold'));
});

test('limits: too-long video and transcript fail with a friendly TOO_LONG', () => {
  assert.doesNotThrow(() => assertVideoLength(3600));
  assert.doesNotThrow(() => assertVideoLength(undefined));
  assert.throws(() => assertVideoLength(LIMITS.maxVideoSeconds + 60), (e: unknown) => e instanceof IngestError && e.code === 'TOO_LONG' && /paste the transcript/.test(e.message));
  assert.throws(() => assertWordBudget(LIMITS.maxTranscriptWords + 1, 'transcript'), (e: unknown) => e instanceof IngestError && e.status === 413);
  assert.doesNotThrow(() => assertWordBudget(LIMITS.maxTranscriptWords + 1, 'document'));
  assert.equal(formatDuration(5 * 3600 + 12 * 60), '5h 12m');
});

test('embedding model families: OpenRouter and OpenAI share a space, others do not', () => {
  assert.equal(modelFamily('openrouter:openai/text-embedding-3-small'), 'text-embedding-3-small');
  const ids = compatibleModelIds('openai:text-embedding-3-small');
  assert.ok(ids.includes('openrouter:openai/text-embedding-3-small'));
  assert.ok(!ids.some(id => id.includes('gemini')));
  assert.ok(compatibleModelIds('gemini:gemini-embedding-001').includes('openrouter:google/gemini-embedding-001'));
});

test('chunkEmbeddingText prefixes title and heading path once', () => {
  assert.equal(chunkEmbeddingText({ text: 'Body', headingPath: ['Doc', 'Setup'] }, 'Doc'), 'Doc > Setup\n\nBody');
  assert.equal(chunkEmbeddingText({ text: 'Body' }, 'Doc'), 'Doc\n\nBody');
});

test('dropNearDuplicates removes re-imported passages but keeps distinct ones', () => {
  const mk = (id: number, text: string) => ({ chunk: { id: `s:${id}`, sourceId: 's', chunkIndex: id, text, wordCount: 10 }, score: 1 });
  const a = prose(10);
  const hits = [mk(0, a), mk(1, a + ' Extra trailing words.'), mk(2, prose(10, 900))];
  assert.deepEqual(dropNearDuplicates(hits).map(h => h.chunk.chunkIndex), [0, 2]);
});
