import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifySourceAccess, verifyWorkspaceAccess } from '@/lib/auth/workspace';
import { SrsError, type QueueScope } from '@/lib/srs/service';

const uuid = z.string().uuid();

/**
 * Read `sourceId` / `workspaceId` from query params and verify the caller
 * owns them. Neither given means "all of the user's cards".
 */
export async function resolveScope(params: URLSearchParams, userId: string): Promise<QueueScope> {
  const sourceId = params.get('sourceId') || undefined;
  const workspaceId = params.get('workspaceId') || undefined;
  if (sourceId) {
    if (!uuid.safeParse(sourceId).success) throw new SrsError('Source not found', 404);
    try {
      await verifySourceAccess(sourceId, userId);
    } catch {
      throw new SrsError('Source not found', 404);
    }
  }
  if (workspaceId) {
    if (!uuid.safeParse(workspaceId).success) throw new SrsError('Workspace not found', 404);
    try {
      await verifyWorkspaceAccess(workspaceId, userId);
    } catch {
      throw new SrsError('Workspace not found', 404);
    }
  }
  return { sourceId, workspaceId };
}

export function tzOffset(params: URLSearchParams): number {
  const raw = Number(params.get('tz'));
  return Number.isFinite(raw) && Math.abs(raw) <= 14 * 60 ? Math.round(raw) : 0;
}

export function srsErrorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof SrsError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error(`[review/${route}]`, error);
  return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
}
