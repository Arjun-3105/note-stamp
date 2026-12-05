import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import { State } from '@/lib/srs/fsrs';
import { srsErrorResponse } from '@/lib/srs/access';

/**
 * GET /api/review/decks
 * One deck per ready source the user owns, with card and due counts.
 * Three queries in total, regardless of how many sources exist.
 */
export async function GET() {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const now = new Date();
    const [sourcesRes, workspacesRes, cardsRes] = await Promise.all([
      supabaseServer
        .from(TABLES.SOURCES)
        .select('id, title, type, workspaceId, createdAt')
        .eq('userId', userId)
        .eq('status', 'ready')
        .order('createdAt', { ascending: false })
        .limit(500),
      supabaseServer.from(TABLES.WORKSPACES).select('id, title').eq('userId', userId).limit(500),
      supabaseServer
        .from(TABLES.REVIEW_CARDS)
        .select('sourceId, state, due, suspended')
        .eq('userId', userId)
        .limit(50_000),
    ]);
    if (sourcesRes.error) throw new Error(sourcesRes.error.message);

    const workspaceTitles = new Map((workspacesRes.data ?? []).map(w => [w.id as string, w.title as string]));
    const counts = new Map<string, { total: number; due: number; fresh: number }>();
    for (const c of (cardsRes.data ?? []) as Array<{ sourceId: string; state: number; due: string; suspended: boolean }>) {
      if (c.suspended) continue;
      const entry = counts.get(c.sourceId) ?? { total: 0, due: 0, fresh: 0 };
      entry.total += 1;
      if (c.state === State.New) entry.fresh += 1;
      else if (new Date(c.due) <= now) entry.due += 1;
      counts.set(c.sourceId, entry);
    }

    const decks = (sourcesRes.data ?? []).map(s => {
      const c = counts.get(s.id) ?? { total: 0, due: 0, fresh: 0 };
      return {
        sourceId: s.id,
        sourceTitle: s.title || 'Untitled source',
        sourceType: s.type,
        workspaceId: s.workspaceId,
        workspaceTitle: workspaceTitles.get(s.workspaceId) ?? null,
        cardCount: c.total,
        dueCount: c.due,
        newCount: c.fresh,
      };
    });

    return NextResponse.json({ decks });
  } catch (error) {
    return srsErrorResponse(error, 'decks');
  }
}
