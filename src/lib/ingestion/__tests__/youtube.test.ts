import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseYouTubeVideoId,
  isYouTubeUrl,
  parseChapters,
  parseClock,
  parseJson3,
  parseTimedTextXml,
  parsePastedTranscript,
  selectCaptionTrack,
  buildTranscriptDocument,
  parseIsoDuration,
  decodeEntities,
} from '../youtube';
import { chunkTimedSegments, formatChunkLabel } from '../../source-chunks';

const ID = 'aircAruvnKk';

test('parseYouTubeVideoId handles every common URL form', () => {
  const cases = [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?feature=share&v=${ID}&t=42s`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}&list=RD`,
    `https://youtu.be/${ID}?si=abc`,
    `https://www.youtube.com/embed/${ID}?start=10`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=shared`,
    `youtube.com/watch?v=${ID}`,
    ID,
  ];
  for (const c of cases) assert.equal(parseYouTubeVideoId(c), ID, c);
  for (const bad of ['', 'https://vimeo.com/123', 'https://www.youtube.com/channel/UCxyz', 'https://evil.com/watch?v=' + ID, 'not a url']) {
    assert.equal(parseYouTubeVideoId(bad), null, bad);
  }
  assert.equal(isYouTubeUrl(`https://youtu.be/${ID}`), true);
  assert.equal(isYouTubeUrl('https://example.com/article'), false);
});

test('parseClock', () => {
  assert.equal(parseClock('0:05'), 5);
  assert.equal(parseClock('12:34'), 754);
  assert.equal(parseClock('1:02:03'), 3723);
  assert.equal(parseClock('1:75'), null);
  assert.equal(parseClock('abc'), null);
});

test('parseChapters follows YouTube rules', () => {
  const description = `Great video.\n\n0:00 Intro\n1:30 - Neurons\n(4:05) Layers\n12:10 | Wrap up\nThanks!`;
  assert.deepEqual(parseChapters(description), [
    { start: 0, title: 'Intro' },
    { start: 90, title: 'Neurons' },
    { start: 245, title: 'Layers' },
    { start: 730, title: 'Wrap up' },
  ]);
  // Must start at 0:00
  assert.deepEqual(parseChapters('0:10 A\n1:00 B\n2:00 C'), []);
  // At least three
  assert.deepEqual(parseChapters('0:00 A\n1:00 B'), []);
  // Ascending
  assert.deepEqual(parseChapters('0:00 A\n2:00 B\n1:00 C'), []);
  assert.deepEqual(parseChapters(undefined), []);
});

test('parseJson3 decodes, joins segs and drops noise', () => {
  const segs = parseJson3({
    events: [
      { tStartMs: 0, dDurationMs: 1000 }, // no segs (window event)
      { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'Hello ' }, { utf8: 'world &amp; friends' }] },
      { tStartMs: 3000, dDurationMs: 500, segs: [{ utf8: '[Music]' }] },
      { tStartMs: 3500, dDurationMs: 500, aAppend: 1, segs: [{ utf8: '\n' }] },
      { tStartMs: 4000, dDurationMs: 1500, segs: [{ utf8: 'it&#39;s  here' }] },
    ],
  });
  assert.deepEqual(segs, [
    { start: 1, duration: 2, text: 'Hello world & friends' },
    { start: 4, duration: 1.5, text: "it's here" },
  ]);
});

test('parseTimedTextXml handles the legacy format', () => {
  const xml = '<transcript><text start="0.5" dur="2">Hi &amp;amp; welcome</text><text start="3">[Music]</text><text start="4.2" dur="1">Next</text></transcript>';
  assert.deepEqual(parseTimedTextXml(xml), [
    { start: 0.5, duration: 2, text: 'Hi & welcome' },
    { start: 4.2, duration: 1, text: 'Next' },
  ]);
});

test('decodeEntities', () => {
  assert.equal(decodeEntities('a &lt;b&gt; &#x41; &#65; &quot;q&quot;'), 'a <b> A A "q"');
});

test('parsePastedTranscript recognises bracketed, bare, seconds and two-line forms', () => {
  const bracketed = parsePastedTranscript('[0:00] Welcome to the course\n[0:12] Today we cover vectors\nand matrices\n[1:05] Let us begin');
  assert.ok(bracketed);
  assert.equal(bracketed!.length, 3);
  assert.equal(bracketed![1].start, 12);
  assert.equal(bracketed![1].text, 'Today we cover vectors and matrices');
  assert.equal(bracketed![1].duration, 53);

  const twoLine = parsePastedTranscript('0:00\nIntro text here\n0:15\nSecond part\n1:02:03\nLate part');
  assert.deepEqual(twoLine!.map(s => s.start), [0, 15, 3723]);

  const seconds = parsePastedTranscript('[0s] a one\n[30s] b two\n[61s] c three');
  assert.deepEqual(seconds!.map(s => s.start), [0, 30, 61]);

  assert.equal(parsePastedTranscript('Just plain prose with no timestamps at all.\nAnother line.'), null);
});

test('selectCaptionTrack prefers manual tracks in the requested language', () => {
  const t = (languageCode: string, kind?: string) => ({ baseUrl: `u-${languageCode}-${kind ?? 'm'}`, languageCode, kind });
  assert.equal(selectCaptionTrack([t('en', 'asr'), t('en'), t('fr')])!.baseUrl, 'u-en-m');
  assert.equal(selectCaptionTrack([t('fr'), t('en', 'asr')])!.baseUrl, 'u-en-asr');
  assert.equal(selectCaptionTrack([t('de', 'asr'), t('fr')])!.baseUrl, 'u-fr-m');
  assert.equal(selectCaptionTrack([t('es'), t('es', 'asr')], 'es')!.baseUrl, 'u-es-m');
  assert.equal(selectCaptionTrack([t('en-GB')])!.languageCode, 'en-GB');
  assert.equal(selectCaptionTrack([]), null);
});

test('parseIsoDuration', () => {
  assert.equal(parseIsoDuration('PT18M40S'), 1120);
  assert.equal(parseIsoDuration('PT1H2M3S'), 3723);
  assert.equal(parseIsoDuration('P1DT1S'), 86401);
  assert.equal(parseIsoDuration('garbage'), undefined);
});

function sentenceSegments(count: number, secondsEach = 4) {
  return Array.from({ length: count }, (_, i) => ({
    start: i * secondsEach,
    duration: secondsEach,
    text: `This is sentence number ${i} about neural networks and learning.`,
  }));
}

test('chunkTimedSegments produces timed, ordered chunks', () => {
  const segments = sentenceSegments(200);
  const chunks = chunkTimedSegments('src', segments, { documentTitle: 'Video' });
  assert.ok(chunks.length > 3);
  chunks.forEach((c, i) => {
    assert.equal(c.chunkIndex, i);
    assert.equal(c.id, `src:${i}`);
    assert.equal(typeof c.startSeconds, 'number');
    assert.ok(c.endSeconds! > c.startSeconds!);
    assert.ok(c.wordCount <= 320 * 1.35 + 20);
  });
  for (let i = 1; i < chunks.length; i += 1) {
    assert.ok(chunks[i].startSeconds! >= chunks[i - 1].startSeconds!);
  }
  // Covers the end of the video.
  assert.ok(chunks.at(-1)!.endSeconds! >= 199 * 4);
  assert.match(formatChunkLabel(chunks[1]), /Time \d+:\d{2}/);
});

test('chunkTimedSegments splits at chapter starts and labels sections', () => {
  const segments = sentenceSegments(60, 5); // 0..295s
  const chapters = [
    { start: 0, title: 'Intro' },
    { start: 100, title: 'Middle' },
    { start: 200, title: 'End' },
  ];
  const chunks = chunkTimedSegments('src', segments, { chapters, documentTitle: 'Video' });
  const titles = chunks.map(c => c.sectionTitle);
  assert.ok(titles.includes('Intro') && titles.includes('Middle') && titles.includes('End'));
  const middle = chunks.find(c => c.sectionTitle === 'Middle')!;
  assert.equal(middle.startSeconds, 100);
  assert.deepEqual(middle.headingPath, ['Video', 'Middle']);
});

test('buildTranscriptDocument inserts chapter headings and timestamps', () => {
  const doc = buildTranscriptDocument(sentenceSegments(40, 5), [
    { start: 0, title: 'Intro' },
    { start: 100, title: 'Body' },
    { start: 150, title: 'Outro' },
  ], 'Video');
  assert.match(doc, /^# Video/);
  assert.match(doc, /## Intro\n\n\[0:00\] /);
  assert.match(doc, /## Body\n\n\[1:40\] /);
  assert.ok((doc.match(/\[\d+:\d{2}\]/g) ?? []).length >= 4);
});
