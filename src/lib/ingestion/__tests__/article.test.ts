import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { sectionsFromArticleDom, cleanTitle, rewriteKnownUrl, extractFromHtml } from '../article';

test('rewriteKnownUrl', () => {
  assert.equal(rewriteKnownUrl(new URL('https://arxiv.org/abs/1706.03762')).toString(), 'https://arxiv.org/pdf/1706.03762');
  assert.equal(
    rewriteKnownUrl(new URL('https://github.com/vercel/next.js/blob/canary/docs/readme.md')).toString(),
    'https://raw.githubusercontent.com/vercel/next.js/canary/docs/readme.md'
  );
  assert.equal(rewriteKnownUrl(new URL('https://example.com/x')).toString(), 'https://example.com/x');
});

test('cleanTitle strips site suffixes', () => {
  assert.equal(cleanTitle('Understanding Closures in JavaScript | MDN', 'MDN'), 'Understanding Closures in JavaScript');
  assert.equal(cleanTitle('A Long Article Title About Databases - The Blog'), 'A Long Article Title About Databases');
  assert.equal(cleanTitle('Short - Title'), 'Short - Title');
});

test('sectionsFromArticleDom keeps structure, code, lists and tables', () => {
  const html = `<body>
    <p>Intro paragraph with <a href="#">a link</a> and <code>inline()</code>.</p>
    <h2>Setup</h2>
    <p>Install it.</p>
    <pre><code class="language-bash">npm install thing
npm run dev</code></pre>
    <h3>Options</h3>
    <ul><li>First option<ul><li>Nested detail</li></ul></li><li>Second option</li></ul>
    <ol><li>Step one</li><li>Step two</li></ol>
    <table><tr><th>Name</th><th>Value</th></tr><tr><td>a</td><td>1</td></tr></table>
    <nav>Should be skipped</nav>
    <h2>Usage</h2>
    <div>Loose text in a div</div>
    <blockquote>Quoted wisdom</blockquote>
  </body>`;
  const dom = new JSDOM(html);
  const sections = sectionsFromArticleDom(dom.window.document.body, 'Doc');

  assert.equal(sections[0].heading, 'Doc');
  assert.match(sections[0].text, /Intro paragraph with a link and inline\(\)\./);

  const setup = sections.find(s => s.heading === 'Setup')!;
  assert.deepEqual(setup.headingPath, ['Doc', 'Setup']);
  assert.match(setup.text, /```bash\nnpm install thing\nnpm run dev\n```/);

  const options = sections.find(s => s.heading === 'Options')!;
  assert.deepEqual(options.headingPath, ['Doc', 'Setup', 'Options']);
  assert.match(options.text, /- First option\n\n  - Nested detail\n\n- Second option/);
  assert.match(options.text, /1\. Step one\n\n2\. Step two/);
  assert.match(options.text, /\| Name \| Value \|\n\| --- \| --- \|\n\| a \| 1 \|/);
  assert.doesNotMatch(options.text, /skipped/);

  const usage = sections.find(s => s.heading === 'Usage')!;
  assert.deepEqual(usage.headingPath, ['Doc', 'Usage']);
  assert.match(usage.text, /Loose text in a div/);
  assert.match(usage.text, /> Quoted wisdom/);
});

test('extractFromHtml reads metadata and JSON-LD', () => {
  const para = 'Gradient descent updates parameters in the direction that reduces the loss. '.repeat(30);
  const html = `<!doctype html><html lang="en-US"><head>
    <title>Gradient Descent Explained | ML Weekly</title>
    <meta property="og:site_name" content="ML Weekly">
    <meta name="author" content="Ada Lovelace">
    <meta property="article:published_time" content="2026-01-02T00:00:00Z">
    <link rel="canonical" href="/posts/gd">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"BlogPosting","headline":"Gradient Descent Explained"}</script>
    </head><body><header>Site nav</header><article><h1>Gradient Descent Explained</h1><p>${para}</p><h2>Learning rate</h2><p>${para}</p></article><footer>©</footer></body></html>`;
  const out = extractFromHtml(html, 'https://mlweekly.example/posts/gd?utm=1')!;
  assert.ok(out);
  assert.equal(out.title, 'Gradient Descent Explained');
  assert.equal(out.metadata.siteName, 'ML Weekly');
  assert.equal(out.metadata.byline, 'Ada Lovelace');
  assert.equal(out.metadata.language, 'en');
  assert.equal(out.metadata.canonicalUrl, 'https://mlweekly.example/posts/gd');
  assert.ok(out.words > 300);
  assert.ok(out.sections.some(s => s.heading === 'Learning rate'));
});
