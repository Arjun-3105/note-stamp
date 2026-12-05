import { NextRequest } from 'next/server';
import { finishGitHubOAuth } from '@/lib/github-oauth';

/** GitHub OAuth callback: verifies `state`, stores the token cookie, returns to the starting page. */
export async function GET(req: NextRequest) {
  return finishGitHubOAuth(req);
}
