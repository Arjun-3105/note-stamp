/**
 * SSRF-safe HTTP GET for user-supplied URLs.
 *
 * - http/https only, default ports only (80/443).
 * - Every DNS answer is checked against private, loopback, link-local,
 *   CGNAT, multicast, reserved and cloud-metadata ranges. The check runs
 *   inside the socket's `lookup` hook, so the address that is validated is
 *   the address that is connected to (no DNS-rebinding window).
 * - Redirects are followed manually (max 5), each hop re-validated.
 * - Body read incrementally with a hard size cap; overall timeout.
 */
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import type { LookupFunction } from 'node:net';
import { IngestError } from '@/lib/ingestion/errors';

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

/* ─── IP classification (unit-tested) ───────────────────────────────── */

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local + cloud metadata (169.254.169.254)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // TEST-NET-1
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // TEST-NET-2
  ['203.0.113.0', 24], // TEST-NET-3
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
];

function isBlockedIPv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  return BLOCKED_V4.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToInt(base) & mask);
  });
}

/** Expand an IPv6 address to 8 hextets. */
function expandIPv6(ip: string): number[] | null {
  let address = ip.toLowerCase().split('%')[0];
  // Embedded dotted IPv4 tail, e.g. ::ffff:1.2.3.4
  const v4Tail = address.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Tail) {
    const n = ipv4ToInt(v4Tail[1]);
    address = address.replace(v4Tail[1], `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`);
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const parts = [...head, ...Array(missing).fill('0'), ...tail].map(h => parseInt(h || '0', 16));
  return parts.length === 8 && parts.every(p => Number.isFinite(p) && p >= 0 && p <= 0xffff) ? parts : null;
}

function isBlockedIPv6(ip: string): boolean {
  const h = expandIPv6(ip);
  if (!h) return true; // unparseable: refuse
  const allZero = h.every(x => x === 0);
  if (allZero) return true; // ::
  if (h.slice(0, 7).every(x => x === 0) && h[7] === 1) return true; // ::1
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d): check the IPv4.
  if (h.slice(0, 5).every(x => x === 0) && (h[5] === 0xffff || h[5] === 0)) {
    const v4 = `${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`;
    return isBlockedIPv4(v4);
  }
  // NAT64 64:ff9b::/96 embeds an IPv4 too.
  if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every(x => x === 0)) {
    return isBlockedIPv4(`${h[6] >> 8}.${h[6] & 0xff}.${h[7] >> 8}.${h[7] & 0xff}`);
  }
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // documentation
  if (h[0] === 0x2002) {
    // 6to4 embeds an IPv4 in hextets 1-2.
    return isBlockedIPv4(`${h[1] >> 8}.${h[1] & 0xff}.${h[2] >> 8}.${h[2] & 0xff}`);
  }
  return false;
}

/** True when an IP literal must never be fetched on behalf of a user. */
export function isBlockedAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isBlockedIPv4(ip);
  if (family === 6) return isBlockedIPv6(ip);
  return true;
}

/* ─── URL validation ────────────────────────────────────────────────── */

export function normalizeUserUrl(input: string): URL {
  const trimmed = (input || '').trim();
  if (!trimmed) throw new IngestError('INVALID_INPUT', 'Enter a web address.');
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    throw new IngestError('INVALID_INPUT', 'That does not look like a valid web address.');
  }
  assertAllowedUrl(url);
  url.hash = '';
  return url;
}

export function assertAllowedUrl(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new IngestError('BLOCKED_URL', 'Only http and https links can be imported.');
  }
  if (url.username || url.password) {
    throw new IngestError('BLOCKED_URL', 'Links with embedded credentials cannot be imported.');
  }
  const defaultPort = url.protocol === 'https:' ? '443' : '80';
  if (url.port && url.port !== defaultPort) {
    throw new IngestError('BLOCKED_URL', 'This link uses a port that cannot be imported.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new IngestError('BLOCKED_URL', 'This address cannot be imported.');
  }
  if (net.isIP(host) && isBlockedAddress(host)) {
    throw new IngestError('BLOCKED_URL', 'This address cannot be imported.');
  }
}

/** DNS lookup that refuses to hand a blocked address to the socket. */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    const list = (addresses as unknown as dns.LookupAddress[]) ?? [];
    if (list.length === 0) return callback(new Error('ENOTFOUND'), '', 0);
    const blocked = list.find(a => isBlockedAddress(a.address));
    if (blocked) {
      const e = new Error(`Blocked address ${blocked.address} for ${hostname}`) as NodeJS.ErrnoException;
      e.code = 'EBLOCKEDADDR';
      return callback(e, '', 0);
    }
    if ((options as dns.LookupOptions).all) {
      return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    }
    callback(null, list[0].address, list[0].family);
  });
};

/* ─── Fetch ─────────────────────────────────────────────────────────── */

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  contentType: string;
  body: Buffer;
}

export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  accept?: string;
}

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function requestOnce(url: URL, options: Required<SafeFetchOptions>, deadline: number): Promise<RawResponse> {
  return new Promise((resolveOuter, rejectOuter) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return rejectOuter(new IngestError('FETCH_FAILED', 'The page took too long to respond.'));
    // `timeout` below is only a socket-idle timeout: a server that drips one
    // byte at a time never trips it. This timer is the hard wall-clock limit.
    let settled = false;
    const hardTimer = setTimeout(() => {
      req.destroy();
      reject(new IngestError('FETCH_FAILED', 'The page took too long to respond.'));
    }, remaining);
    const resolve = (value: RawResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      resolveOuter(value);
    };
    const reject = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      rejectOuter(err);
    };
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      url,
      {
        method: 'GET',
        lookup: guardedLookup,
        timeout: remaining,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: options.accept,
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'gzip, deflate, br',
        },
      },
      res => {
        const status = res.statusCode ?? 0;
        // Do not read bodies of redirects.
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
        }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > options.maxBytes) {
          res.destroy();
          return reject(new IngestError('TOO_LARGE', 'This page is too large to import.'));
        }

        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase();
        let stream: NodeJS.ReadableStream = res;
        if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (encoding === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (encoding === 'br') stream = res.pipe(zlib.createBrotliDecompress());

        const chunks: Buffer[] = [];
        let size = 0;
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.maxBytes) {
            req.destroy();
            reject(new IngestError('TOO_LARGE', 'This page is too large to import.'));
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks) }));
        stream.on('error', err => reject(new IngestError('FETCH_FAILED', 'Could not read the page.', String(err))));
      }
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new IngestError('FETCH_FAILED', 'The page took too long to respond.'));
    });
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err instanceof IngestError) return reject(err);
      if (err.code === 'EBLOCKEDADDR') {
        return reject(new IngestError('BLOCKED_URL', 'This address cannot be imported.', err.message));
      }
      reject(new IngestError('FETCH_FAILED', 'Could not reach that page. Check the link and try again.', `${err.code ?? ''} ${err.message}`));
    });
    req.end();
  });
}

export async function safeFetch(input: string | URL, opts: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const options: Required<SafeFetchOptions> = {
    maxBytes: opts.maxBytes ?? DEFAULT_MAX_BYTES,
    timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    accept: opts.accept ?? 'text/html,application/xhtml+xml,application/pdf,text/plain,text/markdown;q=0.9,*/*;q=0.5',
  };
  const deadline = Date.now() + options.timeoutMs;
  let url = typeof input === 'string' ? normalizeUserUrl(input) : input;
  assertAllowedUrl(url);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const res = await requestOnce(url, options, deadline);
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.location;
      if (!location) throw new IngestError('FETCH_FAILED', 'The page redirected without a destination.');
      const next = new URL(location, url);
      assertAllowedUrl(next);
      url = next;
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      throw new IngestError('FETCH_FAILED', 'That page requires a login or blocks automated access.', `HTTP ${res.status}`);
    }
    if (res.status === 404 || res.status === 410) {
      throw new IngestError('FETCH_FAILED', 'That page was not found.', `HTTP ${res.status}`);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new IngestError('FETCH_FAILED', 'The website returned an error. Try again later.', `HTTP ${res.status}`);
    }
    return {
      finalUrl: url.toString(),
      status: res.status,
      contentType: String(res.headers['content-type'] ?? '').toLowerCase(),
      body: res.body,
    };
  }
  throw new IngestError('FETCH_FAILED', 'The page redirected too many times.');
}

/** Decode a body using the charset from the content-type or a <meta charset>. */
export function decodeBody(body: Buffer, contentType: string): string {
  let charset = contentType.match(/charset=([^;]+)/i)?.[1]?.trim().replace(/["']/g, '');
  if (!charset && /html/.test(contentType)) {
    const head = body.subarray(0, 4096).toString('latin1');
    charset = head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
  }
  try {
    return new TextDecoder(charset || 'utf-8').decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}
