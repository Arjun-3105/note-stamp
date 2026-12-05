/**
 * GitHub OAuth (used only to read the learner's repositories for practical
 * assessments). Adds the CSRF `state` check the flow was missing and sends
 * the user back to the page they started from.
 */
import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { randomBytes, timingSafeEqual } from 'crypto';

const STATE_COOKIE = 'gh_oauth_state';
const RETURN_COOKIE = 'gh_oauth_return';
const DEFAULT_RETURN = '/dashboard';

function appBase(req: NextRequest): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL || req.nextUrl.origin).replace(/\/+$/, '');
}

/** Only same-site relative paths, so the flow cannot be used as an open redirect. */
export function safeReturnPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return DEFAULT_RETURN;
  if (value.startsWith('/api/')) return DEFAULT_RETURN;
  return value.slice(0, 500);
}

const shortCookie = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, maxAge: 600, path: '/' };

export async function startGitHubOAuth(req: NextRequest) {
  const clientId = process.env.GITHUB_CLIENT_ID;
  if (!clientId) return NextResponse.json({ error: 'GitHub sign-in is not configured.' }, { status: 503 });
  const state = randomBytes(24).toString('hex');
  const jar = await cookies();
  jar.set(STATE_COOKIE, state, shortCookie);
  jar.set(RETURN_COOKIE, safeReturnPath(req.nextUrl.searchParams.get('returnTo')), shortCookie);
  // redirect_uri is omitted on purpose: GitHub uses the callback registered on the OAuth app.
  const params = new URLSearchParams({ client_id: clientId, scope: 'read:user repo', state, allow_signup: 'true' });
  return NextResponse.redirect(`https://github.com/login/oauth/authorize?${params}`);
}

function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function finishGitHubOAuth(req: NextRequest) {
  const base = appBase(req);
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value;
  const returnTo = safeReturnPath(jar.get(RETURN_COOKIE)?.value);
  jar.delete(STATE_COOKIE);
  jar.delete(RETURN_COOKIE);

  const fail = (reason: string) => {
    const url = new URL(returnTo, base);
    url.searchParams.set('gh_error', reason);
    return NextResponse.redirect(url);
  };

  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  if (req.nextUrl.searchParams.get('error') || !code) return fail('denied');
  if (!expected || !state || !sameState(state, expected)) return fail('state_mismatch');

  let accessToken: string | undefined;
  try {
    const res = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ client_id: process.env.GITHUB_CLIENT_ID, client_secret: process.env.GITHUB_CLIENT_SECRET, code }),
      signal: AbortSignal.timeout(15_000),
    });
    accessToken = ((await res.json()) as { access_token?: string }).access_token;
  } catch {
    accessToken = undefined;
  }
  if (!accessToken) return fail('token_exchange_failed');

  jar.set('gh_token', accessToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24,
    path: '/',
  });
  const url = new URL(returnTo, base);
  url.searchParams.set('gh', 'connected');
  return NextResponse.redirect(url);
}
