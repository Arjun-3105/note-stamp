import { NextRequest } from 'next/server';
import { startGitHubOAuth } from '@/lib/github-oauth';

/** GET /api/auth/github?returnTo=/learn/... starts the GitHub OAuth flow. */
export async function GET(req: NextRequest) {
  return startGitHubOAuth(req);
}
