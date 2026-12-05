import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getProgress, saveProgress, listProgressByUser, listProgressByWorkspace, type UserProgress } from '@/lib/progress';
import { verifySourceAccess } from '@/lib/auth/workspace';

const union = <T,>(a: T[] = [], b: T[] = []) => Array.from(new Set([...a, ...b]));

export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const url = req.nextUrl;
    const sourceId = url.searchParams.get('sourceId');
    const workspaceId = url.searchParams.get('workspaceId');

    if (sourceId) {
      const p = await getProgress(userId, sourceId);
      return NextResponse.json({ progress: p });
    }
    if (workspaceId) {
      const list = await listProgressByWorkspace(userId, workspaceId);
      return NextResponse.json({ progresses: list });
    }
    const list = await listProgressByUser(userId);
    return NextResponse.json({ progresses: list });
  } catch (e) {
    console.error('[progress] GET', e);
    return NextResponse.json({ error: 'Failed to fetch progress' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const body = await req.json() as Partial<UserProgress> & {
      sourceId: string;
      workspaceId: string;
      replace?: boolean;
      removeChunks?: number[];
      removePages?: number[];
      removeTopics?: string[];
    };
    if (!body.sourceId || !body.workspaceId) return NextResponse.json({ error: 'sourceId and workspaceId required' }, { status: 400 });

    let source;
    try {
      source = await verifySourceAccess(body.sourceId, userId);
    } catch {
      return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    }

    const existing = await getProgress(userId, body.sourceId);

    // Merge by union by default so a stale client (or two open tabs) can never
    // erase progress. Pass `replace: true` to deliberately un-mark items.
    // `remove*` lists un-mark items explicitly.
    const pick = <T,>(incoming: T[] | undefined, current: T[] | undefined, remove: T[] = []) =>
      (body.replace ? incoming ?? current ?? [] : union(current ?? [], incoming ?? [])).filter(v => !remove.includes(v));

    const merged: UserProgress = {
      userId,
      workspaceId: source.workspaceId,
      sourceId: body.sourceId,
      completedChunks: pick(body.completedChunks, existing?.completedChunks, body.removeChunks),
      completedPages: pick(body.completedPages, existing?.completedPages, body.removePages),
      completedTopics: pick(body.completedTopics, existing?.completedTopics, body.removeTopics),
      totalChunks: body.totalChunks ?? existing?.totalChunks,
      totalPages: body.totalPages ?? existing?.totalPages,
      totalTopics: body.totalTopics ?? existing?.totalTopics,
      updatedAt: new Date().toISOString(),
    };

    const saved = await saveProgress(merged);
    return NextResponse.json({ progress: saved });
  } catch (e) {
    console.error('[progress] POST', e);
    return NextResponse.json({ error: 'Failed to save progress' }, { status: 500 });
  }
}
