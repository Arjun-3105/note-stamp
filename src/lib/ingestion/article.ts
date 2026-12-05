/**
 * Article / web page extraction for URL imports.
 *
 *   URL rewrites (arXiv abs → PDF, GitHub blob → raw)
 *   → SSRF-safe fetch
 *   → by content type: HTML (Readability + DOM walk), PDF (page extractor),
 *     plain text / markdown
 *   → fallbacks for JS-heavy pages: ScrapeGraph (if configured), Jina Reader
 *     (only when READER_FALLBACK=jina, since it sends the URL to a third party)
 */
import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { safeFetch, decodeBody, normalizeUserUrl } from '@/lib/ingestion/safe-fetch';
import { IngestError } from '@/lib/ingestion/errors';
import { extractPdfPages } from '@/lib/ingestion/pdf-pages';
import {
  extractSectionsFromMarkdown,
  extractSectionsFromPlainText,
  flattenSections,
  normalizeStructuredText,
  type TextSection,
} from '@/lib/ingestion/structured-text';
import { scrapeUrlWithScrapeGraph, isScrapeGraphConfigured } from '@/lib/ingestion/scrapegraph';
import { isYouTubeUrl } from '@/lib/ingestion/youtube';
import type { ChunkSourcePage } from '@/lib/source-chunks';

export type ArticleExtractor = 'readability' | 'scrapegraph' | 'jina' | 'pdf' | 'plain';

export interface ArticleMetadata {
  siteName?: string;
  byline?: string;
  publishedAt?: string;
  description?: string;
  language?: string;
  canonicalUrl?: string;
  image?: string;
}

export interface ArticleExtraction {
  title: string;
  finalUrl: string;
  extractor: ArticleExtractor;
  document: string;
  sections?: TextSection[];
  pages?: ChunkSourcePage[];
  metadata: ArticleMetadata;
}

const MIN_ARTICLE_WORDS = 150;

/* ─── URL rewrites ──────────────────────────────────────────────────── */

export function rewriteKnownUrl(url: URL): URL {
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'arxiv.org') {
    const m = url.pathname.match(/^\/abs\/(.+?)\/?$/);
    if (m) return new URL(`https://arxiv.org/pdf/${m[1]}`);
  }
  if (host === 'github.com') {
    const m = url.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
    if (m) return new URL(`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`);
  }
  return url;
}

/** Best-effort title for a PDF: arXiv metadata, else a title-like first line. */
async function pdfTitle(originalUrl: URL, firstPageText: string, fallback: string): Promise<string> {
  if (originalUrl.hostname.replace(/^www\./, '') === 'arxiv.org' && originalUrl.pathname.startsWith('/abs/')) {
    try {
      const abs = await safeFetch(originalUrl, { maxBytes: 2 * 1024 * 1024, timeoutMs: 8000, accept: 'text/html' });
      const html = decodeBody(abs.body, abs.contentType);
      const title = html.match(/<meta\s+name="citation_title"\s+content="([^"]+)"/i)?.[1];
      if (title) return cleanTitle(title.replace(/&amp;/g, '&'));
    } catch {
      // fall through to heuristics
    }
  }
  const line = firstPageText
    .split('\n')
    .map(l => l.trim())
    .find(l => {
      const words = l.split(/\s+/).length;
      return words >= 3 && words <= 20 && l.length <= 200 && /[a-z]/.test(l) && !/^(arxiv|doi|https?:|©|copyright|provided)/i.test(l);
    });
  return cleanTitle(line ?? fallback);
}

/* ─── Metadata ──────────────────────────────────────────────────────── */

function meta(doc: Document, ...names: string[]): string | undefined {
  for (const name of names) {
    const el = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
    const content = el?.getAttribute('content')?.trim();
    if (content) return content;
  }
  return undefined;
}

interface JsonLdArticle {
  headline?: string;
  datePublished?: string;
  author?: string;
  publisher?: string;
}

function readJsonLd(doc: Document): JsonLdArticle {
  const out: JsonLdArticle = {};
  const articleTypes = /^(Article|NewsArticle|BlogPosting|TechArticle|ScholarlyArticle|Report|HowTo)$/;
  const nameOf = (v: unknown): string | undefined => {
    if (!v) return undefined;
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map(nameOf).filter(Boolean).join(', ') || undefined;
    if (typeof v === 'object' && v && 'name' in v) return String((v as { name: unknown }).name);
    return undefined;
  };
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const parsed = JSON.parse(script.textContent || 'null');
      const nodes: unknown[] = Array.isArray(parsed) ? parsed : parsed?.['@graph'] ?? [parsed];
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        const n = node as Record<string, unknown>;
        const types = ([] as unknown[]).concat(n['@type'] ?? []).map(String);
        if (!types.some(t => articleTypes.test(t))) continue;
        out.headline ??= typeof n.headline === 'string' ? n.headline : undefined;
        out.datePublished ??= typeof n.datePublished === 'string' ? n.datePublished : undefined;
        out.author ??= nameOf(n.author);
        out.publisher ??= nameOf(n.publisher);
      }
    } catch {
      // malformed JSON-LD is common; ignore
    }
  }
  return out;
}

/** Strip " | Site Name" / " - Site Name" suffixes from page titles. */
export function cleanTitle(title: string, siteName?: string): string {
  let t = title.replace(/\s+/g, ' ').trim();
  const separators = /\s+[|\-–—·:]\s+/;
  const parts = t.split(separators);
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    const lastIsSite =
      (siteName && last.toLowerCase().includes(siteName.toLowerCase())) ||
      (last.split(/\s+/).length <= 4 && parts.slice(0, -1).join(' ').length >= 15);
    if (lastIsSite) t = t.slice(0, t.lastIndexOf(last)).replace(/\s+[|\-–—·:]\s*$/, '').trim();
  }
  return t.slice(0, 300);
}

/* ─── DOM → sections ────────────────────────────────────────────────── */

const SKIP_TAGS = new Set(['NAV', 'ASIDE', 'FOOTER', 'HEADER', 'FORM', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'BUTTON', 'svg', 'SVG', 'IFRAME', 'SELECT', 'TEMPLATE']);
const PARAGRAPH_TAGS = new Set(['P', 'BLOCKQUOTE', 'FIGCAPTION', 'DD', 'DT', 'CAPTION', 'SUMMARY', 'ADDRESS']);
const INLINE_TAGS = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'BR', 'CITE', 'CODE', 'DATA', 'DFN', 'EM', 'I', 'KBD', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'IMG', 'MATH', 'LABEL', 'INS', 'DEL']);

function cleanInline(text: string): string {
  return text.replace(/ /g, ' ').replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function tableToMarkdown(table: Element): string {
  const rows = Array.from(table.querySelectorAll('tr'))
    .map(tr => Array.from(tr.children).map(cell => cleanInline(cell.textContent || '').replace(/\|/g, '\\|')))
    .filter(cells => cells.some(Boolean));
  if (rows.length === 0) return '';
  const width = Math.max(...rows.map(r => r.length));
  const pad = (r: string[]) => [...r, ...Array(width - r.length).fill('')];
  const lines = rows.map(r => `| ${pad(r).join(' | ')} |`);
  lines.splice(1, 0, `| ${Array(width).fill('---').join(' | ')} |`);
  return lines.join('\n');
}

function codeLanguage(pre: Element): string {
  const cls = `${pre.getAttribute('class') ?? ''} ${pre.querySelector('code')?.getAttribute('class') ?? ''}`;
  return cls.match(/(?:language|lang)-([\w+#-]+)/)?.[1] ?? '';
}

/**
 * Walk the cleaned article DOM in reading order. Headings build a heading
 * path; paragraphs, list items, quotes, code blocks and tables become blocks.
 */
export function sectionsFromArticleDom(root: Element, documentTitle?: string): TextSection[] {
  const sections: TextSection[] = [];
  // Level-aware heading stack; the document title sits at level 0.
  let levels: Array<{ level: number; text: string }> = documentTitle ? [{ level: 0, text: documentTitle }] : [];
  let headingStack: string[] = levels.map(l => l.text);
  let heading = documentTitle;
  let blocks: string[] = [];

  const flush = () => {
    const text = blocks.join('\n\n').trim();
    if (text) sections.push({ heading, headingPath: headingStack.length ? [...headingStack] : undefined, text });
    blocks = [];
  };
  const push = (text: string) => {
    // Keep leading indentation (nested list items); trim the end only.
    if (text.trim()) blocks.push(text.replace(/^\n+/, '').trimEnd());
  };

  const walk = (node: Element, listDepth = 0) => {
    let inlineBuffer = '';
    const flushInline = () => {
      const t = cleanInline(inlineBuffer);
      if (t) push(t);
      inlineBuffer = '';
    };

    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        inlineBuffer += child.textContent ?? '';
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      const tag = el.tagName.toUpperCase();
      if (SKIP_TAGS.has(tag) || SKIP_TAGS.has(el.tagName)) continue;
      if (el.getAttribute('aria-hidden') === 'true' || el.getAttribute('hidden') !== null) continue;

      if (INLINE_TAGS.has(tag)) {
        inlineBuffer += tag === 'BR' ? '\n' : el.textContent ?? '';
        continue;
      }
      flushInline();

      if (/^H[1-6]$/.test(tag)) {
        const text = cleanInline(el.textContent || '');
        if (!text) continue;
        flush();
        const level = Number(tag[1]);
        // An H1 repeating the title does not start a new level.
        if (level === 1 && documentTitle && text.toLowerCase() === documentTitle.toLowerCase()) continue;
        levels = levels.filter(l => l.level < level);
        levels.push({ level, text });
        headingStack = levels.map(l => l.text);
        heading = text;
        continue;
      }
      if (tag === 'PRE') {
        const code = (el.textContent || '').replace(/\s+$/, '');
        if (code.trim()) push('```' + codeLanguage(el) + '\n' + code + '\n```');
        continue;
      }
      if (tag === 'TABLE') {
        push(tableToMarkdown(el));
        continue;
      }
      if (tag === 'LI') {
        // Own text first, nested lists after, indented.
        const clone = el.cloneNode(true) as Element;
        clone.querySelectorAll('ul, ol').forEach(n => n.remove());
        const own = cleanInline(clone.textContent || '');
        const parentTag = el.parentElement?.tagName.toUpperCase();
        const marker = parentTag === 'OL' ? `${Array.from(el.parentElement!.children).indexOf(el) + 1}.` : '-';
        if (own) push(`${'  '.repeat(listDepth)}${marker} ${own}`);
        Array.from(el.children)
          .filter(c => c.tagName === 'UL' || c.tagName === 'OL')
          .forEach(list => walk(list, listDepth + 1));
        continue;
      }
      if (PARAGRAPH_TAGS.has(tag)) {
        const text = cleanInline(el.textContent || '');
        if (text) push(tag === 'BLOCKQUOTE' ? `> ${text}` : text);
        continue;
      }
      if (tag === 'FIGURE') {
        const caption = el.querySelector('figcaption');
        const pre = el.querySelector('pre');
        if (pre) walk(el, listDepth);
        else if (caption) push(cleanInline(caption.textContent || ''));
        continue;
      }
      walk(el, tag === 'UL' || tag === 'OL' ? listDepth : listDepth);
    }
    flushInline();
  };

  walk(root);
  flush();

  // Merge list items that ended up as separate blocks into tidier sections.
  return sections.map(s => ({ ...s, text: s.text.replace(/\n{3,}/g, '\n\n') }));
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/* ─── HTML ──────────────────────────────────────────────────────────── */

interface HtmlExtraction {
  title: string;
  sections: TextSection[];
  document: string;
  words: number;
  metadata: ArticleMetadata;
}

export function extractFromHtml(html: string, url: string): HtmlExtraction | null {
  const virtualConsole = new VirtualConsole(); // swallow CSS parse noise
  const dom = new JSDOM(html, { url, virtualConsole });
  const doc = dom.window.document;

  const jsonLd = readJsonLd(doc);
  const canonicalHref = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  let canonicalUrl: string | undefined;
  try {
    canonicalUrl = canonicalHref ? new URL(canonicalHref, url).toString() : undefined;
  } catch {}

  const metadata: ArticleMetadata = {
    siteName: meta(doc, 'og:site_name', 'application-name') ?? jsonLd.publisher,
    byline: meta(doc, 'author', 'article:author', 'parsely-author') ?? jsonLd.author,
    publishedAt: meta(doc, 'article:published_time', 'datePublished', 'pubdate', 'date') ?? jsonLd.datePublished,
    description: meta(doc, 'og:description', 'description', 'twitter:description'),
    language: doc.documentElement.getAttribute('lang')?.split(/[-_]/)[0]?.toLowerCase() || undefined,
    canonicalUrl,
    image: meta(doc, 'og:image', 'twitter:image'),
  };
  const fallbackTitle = meta(doc, 'og:title', 'twitter:title') ?? jsonLd.headline ?? doc.title;

  const article = new Readability(doc, { charThreshold: 300, keepClasses: true }).parse();
  dom.window.close();
  if (!article?.content) return null;

  metadata.byline ??= article.byline || undefined;
  metadata.siteName ??= article.siteName || undefined;
  metadata.publishedAt ??= (article as { publishedTime?: string }).publishedTime || undefined;
  metadata.language ??= article.lang?.split(/[-_]/)[0]?.toLowerCase() || undefined;
  metadata.description ??= article.excerpt || undefined;

  // Readability's title (from <title>/og:title) is the most reliable; some
  // sites (e.g. Wikipedia) put a short description in the JSON-LD headline.
  const title = cleanTitle(article.title || fallbackTitle || jsonLd.headline || new URL(url).hostname, metadata.siteName);
  const contentDom = new JSDOM(`<body>${article.content}</body>`, { virtualConsole });
  const sections = sectionsFromArticleDom(contentDom.window.document.body, title);
  contentDom.window.close();

  const document = flattenSections(sections);
  return { title, sections, document, words: wordCount(document), metadata };
}

/* ─── Fallbacks ─────────────────────────────────────────────────────── */

async function jinaReader(url: string): Promise<{ title: string; markdown: string } | null> {
  if ((process.env.READER_FALLBACK || '').toLowerCase() !== 'jina') return null;
  const headers: Record<string, string> = { Accept: 'text/plain', 'X-Return-Format': 'markdown' };
  if (process.env.JINA_API_KEY) headers.Authorization = `Bearer ${process.env.JINA_API_KEY.trim()}`;
  const res = await fetch(`https://r.jina.ai/${url}`, { headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) return null;
  const body = await res.text();
  const title = body.match(/^Title:\s*(.+)$/m)?.[1]?.trim() ?? new URL(url).hostname;
  const markdown = body.includes('Markdown Content:') ? body.split('Markdown Content:').slice(1).join('Markdown Content:') : body;
  return { title, markdown: normalizeStructuredText(markdown) };
}

async function renderedFallback(url: string): Promise<{ title: string; sections: TextSection[]; extractor: ArticleExtractor } | null> {
  if (isScrapeGraphConfigured()) {
    try {
      const scraped = await scrapeUrlWithScrapeGraph(url);
      const title = cleanTitle(scraped.title);
      const sections = extractSectionsFromMarkdown(scraped.markdown, title);
      if (wordCount(flattenSections(sections)) >= MIN_ARTICLE_WORDS) return { title, sections, extractor: 'scrapegraph' };
    } catch (err) {
      console.warn('[article] ScrapeGraph fallback failed:', err instanceof Error ? err.message : err);
    }
  }
  try {
    const jina = await jinaReader(url);
    if (jina) {
      const title = cleanTitle(jina.title);
      const sections = extractSectionsFromMarkdown(jina.markdown, title);
      if (wordCount(flattenSections(sections)) >= MIN_ARTICLE_WORDS) return { title, sections, extractor: 'jina' };
    }
  } catch (err) {
    console.warn('[article] Jina fallback failed:', err instanceof Error ? err.message : err);
  }
  return null;
}

/* ─── Entry point ───────────────────────────────────────────────────── */

export async function extractArticle(input: string): Promise<ArticleExtraction> {
  if (isYouTubeUrl(input)) {
    throw new IngestError('INVALID_INPUT', 'This is a YouTube link. Use the YouTube Video import instead.');
  }
  const original = normalizeUserUrl(input);
  const requested = rewriteKnownUrl(original);
  const fetched = await safeFetch(requested);
  const type = fetched.contentType;
  const finalUrl = fetched.finalUrl;
  const urlTitle = decodeURIComponent(new URL(finalUrl).pathname.split('/').filter(Boolean).pop() || new URL(finalUrl).hostname);

  // PDF (by header or magic bytes).
  if (type.includes('application/pdf') || fetched.body.subarray(0, 5).toString('latin1') === '%PDF-') {
    let extracted;
    try {
      extracted = await extractPdfPages(fetched.body);
    } catch (err) {
      throw new IngestError('UNSUPPORTED_CONTENT', 'This PDF could not be read.', err instanceof Error ? err.message : String(err));
    }
    return {
      title: await pdfTitle(original, extracted.pages[0]?.text ?? '', urlTitle.replace(/\.pdf$/i, '')),
      finalUrl,
      extractor: 'pdf',
      document: extracted.fullText,
      pages: extracted.pages,
      metadata: { canonicalUrl: finalUrl },
    };
  }

  // Plain text / markdown (raw GitHub files, .md, .txt).
  if (type.startsWith('text/plain') || type.includes('markdown')) {
    const text = normalizeStructuredText(decodeBody(fetched.body, type));
    const title = cleanTitle(text.match(/^#\s+(.+)$/m)?.[1] ?? urlTitle);
    const sections = /^#{1,6}\s/m.test(text) ? extractSectionsFromMarkdown(text, title) : extractSectionsFromPlainText(text, title);
    return { title, finalUrl, extractor: 'plain', sections, document: flattenSections(sections), metadata: { canonicalUrl: finalUrl } };
  }

  if (!type.includes('html') && !type.includes('xml') && type !== '') {
    throw new IngestError('UNSUPPORTED_CONTENT', 'This link is not a web page, PDF or text file.', `content-type ${type}`);
  }

  const html = decodeBody(fetched.body, type || 'text/html');
  let extracted: HtmlExtraction | null = null;
  try {
    extracted = extractFromHtml(html, finalUrl);
  } catch (err) {
    console.warn('[article] Readability failed:', err instanceof Error ? err.message : err);
  }

  if (extracted && extracted.words >= MIN_ARTICLE_WORDS) {
    return {
      title: extracted.title,
      finalUrl,
      extractor: 'readability',
      sections: extracted.sections,
      document: extracted.document,
      metadata: extracted.metadata,
    };
  }

  // Thin or failed extraction: usually a JavaScript-rendered page.
  const rendered = await renderedFallback(finalUrl);
  if (rendered) {
    return {
      title: rendered.title,
      finalUrl,
      extractor: rendered.extractor,
      sections: rendered.sections,
      document: flattenSections(rendered.sections),
      metadata: extracted?.metadata ?? { canonicalUrl: finalUrl },
    };
  }

  if (extracted && extracted.words > 0) {
    // Short but real content (e.g. a brief reference page): let the pipeline's
    // minimum-length check decide.
    return {
      title: extracted.title,
      finalUrl,
      extractor: 'readability',
      sections: extracted.sections,
      document: extracted.document,
      metadata: extracted.metadata,
    };
  }

  throw new IngestError(
    'EMPTY_CONTENT',
    'We could not find readable article text on this page. It may need JavaScript or a login. Try copying the text into a Raw Text import.'
  );
}
