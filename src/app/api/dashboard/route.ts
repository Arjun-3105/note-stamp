import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { listWorkspacesByUser } from '@/lib/db/workspaces';
import { listBadgesByUser } from '@/lib/db/badges';
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import { getStats } from '@/lib/srs/service';
import { tzOffset } from '@/lib/srs/access';
import { listQuizAttemptsByUser } from '@/lib/db/quizzes';
import { getMonthlyTokenUsage } from '@/lib/db/usage';
import { getUser } from '@/lib/db/users';
import { listProgressByUser } from '@/lib/progress';

interface DashSource {
  $id: string;
  title: string;
  sourceType: string;
  status: string;
  createdAt: string;
  workspaceId: string;
  workspaceTitle: string;
}

/** Local calendar day key (YYYY-MM-DD) for a timestamp, given a getTimezoneOffset() value. */
function dayKey(iso: string | Date, tzOffsetMinutes: number): string {
  const t = (typeof iso === 'string' ? new Date(iso) : iso).getTime() - tzOffsetMinutes * 60_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Current and best run of consecutive active days. Today not yet active does not break the current run. */
function computeStreak(activeDays: Set<string>, todayKey: string): { current: number; best: number } {
  const prev = (key: string) => {
    const d = new Date(`${key}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };
  let current = 0;
  let cursor = activeDays.has(todayKey) ? todayKey : prev(todayKey);
  while (activeDays.has(cursor)) { current++; cursor = prev(cursor); }

  let best = 0;
  for (const day of activeDays) {
    if (activeDays.has(prev(day))) continue; // only count from the start of each run
    let len = 0;
    let k = day;
    while (activeDays.has(k)) {
      len++;
      const d = new Date(`${k}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      k = d.toISOString().slice(0, 10);
    }
    best = Math.max(best, len);
  }
  return { current, best: Math.max(best, current) };
}

/**
 * GET /api/dashboard?tz=<Date#getTimezoneOffset()>
 * Aggregated data for the home dashboard — workspaces, sources, notes,
 * quiz attempts, badges, streak, spaced-repetition review, and usage.
 * A fixed number of queries regardless of how many workspaces or sources exist.
 */
export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const tz = tzOffset(req.nextUrl.searchParams);

    // ── Parallel top-level fetches ────────────────────────────────
    const [user, workspacesRaw, badgesRaw, quizAttempts, usage, allProgress, reviewStats] = await Promise.all([
      getUser(userId),
      listWorkspacesByUser(userId),
      listBadgesByUser(userId),
      listQuizAttemptsByUser(userId),
      getMonthlyTokenUsage(userId),
      listProgressByUser(userId),
      getStats(userId, {}, { tzOffsetMinutes: tz, heatmapDays: 60 }).catch(err => {
        console.error('[dashboard] review stats failed', err);
        return null;
      }),
    ]);

    // ── Active workspaces (exclude archived) ──────────────────────
    const workspaces = workspacesRaw.filter(w => w.status === 'active');

    // ── Progress aggregates per workspace (backend-backed chunk/page/topic tracking) ──
    const progressByWs = new Map<string, {done:number,total:number}>();
    for(const p of allProgress){
      const ws = p.workspaceId;
      if(!ws) continue;
      const done = (p.completedChunks?.length||0)+(p.completedPages?.length||0)+(p.completedTopics?.length||0);
      const total = (p.totalChunks||0)+(p.totalPages||0)+(p.totalTopics||0);
      if(!total) continue;
      const agg = progressByWs.get(ws) || {done:0,total:0};
      agg.done += done; agg.total += total;
      progressByWs.set(ws, agg);
    }

    // ── Sources for the 8 most recently-updated workspaces: one query ──
    const recentWs = workspaces.slice(0, 8);
    const wsTitle = new Map(recentWs.map(w => [w.$id, w.title]));
    let wsSources: DashSource[] = [];
    if (recentWs.length > 0) {
      const { data, error } = await supabaseServer
        .from(TABLES.SOURCES)
        .select('id, title, type, status, createdAt, workspaceId')
        .eq('userId', userId)
        .in('workspaceId', recentWs.map(w => w.$id))
        .order('createdAt', { ascending: false })
        .limit(2000);
      if (error) console.error('[dashboard] sources query failed', error.message);
      wsSources = (data ?? []).map(r => ({
        $id: r.id as string,
        title: r.title as string,
        sourceType: r.type as string,
        status: r.status as string,
        createdAt: r.createdAt as string,
        workspaceId: r.workspaceId as string,
        workspaceTitle: wsTitle.get(r.workspaceId as string) ?? '',
      }));
    }
    const sourceCountMap = new Map<string, number>();
    for (const s of wsSources) sourceCountMap.set(s.workspaceId, (sourceCountMap.get(s.workspaceId) ?? 0) + 1);

    const recentSources = wsSources.filter(s => s.status === 'ready').slice(0, 5);

    // ── Notes count (recent sources only): one query ──────────────
    const notesCountMap: Record<string, number> = {};
    if (recentSources.length > 0) {
      const { data: noteRows } = await supabaseServer
        .from(TABLES.NOTES)
        .select('sourceId')
        .in('sourceId', recentSources.map(s => s.$id))
        .limit(5000);
      for (const n of (noteRows ?? []) as Array<{ sourceId: string }>) {
        notesCountMap[n.sourceId] = (notesCountMap[n.sourceId] ?? 0) + 1;
      }
    }

    // ── Streak: any study day counts (a quiz attempt or a card review) ──
    const todayKey = dayKey(new Date(), tz);
    const activeDays = new Set<string>(quizAttempts.map(q => dayKey(q.takenAt, tz)));
    for (const h of reviewStats?.heatmap ?? []) if (h.count > 0) activeDays.add(h.date);
    const { current: currentStreak, best: bestStreak } = computeStreak(activeDays, todayKey);

    // Last 7 days activity (for streak dots), oldest first
    const last7: boolean[] = Array.from({ length: 7 }, (_, i) =>
      activeDays.has(dayKey(new Date(Date.now() - (6 - i) * 86_400_000), tz))
    );

    // ── Today's checkpoints (quiz score proxy) ────────────────────
    const todayAttempts = quizAttempts.filter(q => dayKey(q.takenAt, tz) === todayKey);
    const todayCheckpoints = todayAttempts.filter(q => q.passed).length;

    // ── Recommended next: workspaces with lowest progress first ──
    const recommended = workspaces
      .filter(w => w.totalUnits > 0)
      .sort((a, b) => {
        const pctA = a.completedUnits / a.totalUnits;
        const pctB = b.completedUnits / b.totalUnits;
        return pctA - pctB; // ascending: lowest first
      })
      .slice(0, 3)
      .map(w => ({
        id: w.$id,
        title: w.title,
        pct: w.totalUnits > 0 ? Math.round((w.completedUnits / w.totalUnits) * 100) : 0,
      }));

    // ── Recent activity ───────────────────────────────────────────
    // Combine quiz attempts + sources into a timeline
    const activity = [
      ...quizAttempts.slice(0, 5).map(q => ({
        type: 'quiz' as const,
        title: `Quiz attempt`,
        sourceId: q.sourceId,
        time: q.takenAt,
        score: q.score,
        passed: q.passed,
      })),
      ...recentSources.slice(0, 5).map(s => ({
        type: 'source' as const,
        title: s.title,
        sourceId: s.$id,
        workspaceId: s.workspaceId,
        time: s.createdAt,
        sourceType: s.sourceType,
      })),
    ]
      .sort((a, b) => (b.time > a.time ? 1 : -1))
      .slice(0, 6);

    // ── Response ──────────────────────────────────────────────────
    return NextResponse.json({
      plan: user?.plan ?? 'free',
      usage: {
        totalTokens: usage.inputTokens + usage.outputTokens,
        freeLimit: 100_000,
        isPro: user?.plan === 'pro',
      },
      workspaces: workspaces.slice(0, 8).map(w => {
        const actualSourceCount = sourceCountMap.get(w.$id) ?? w.sourceCount;
        const prog = progressByWs.get(w.$id);
        const trackedPct = prog && prog.total ? Math.round((prog.done / prog.total)*100) : null;
        // Prefer tracked progress if available, else DB totalUnits
        const pct = trackedPct !== null ? trackedPct : (w.totalUnits > 0 ? Math.round((w.completedUnits / w.totalUnits) * 100) : 0);
        return {
          id: w.$id,
          title: w.title,
          description: w.description,
          sourceCount: actualSourceCount,
          completedUnits: w.completedUnits,
          totalUnits: w.totalUnits,
          pct,
          trackedPct,
          progress: prog ? { done: prog.done, total: prog.total } : null,
          updatedAt: w.updatedAt,
        };
      }),
      recentSources: recentSources.map(s => ({
        id: s.$id,
        title: s.title,
        sourceType: s.sourceType,
        workspaceId: s.workspaceId,
        workspaceTitle: s.workspaceTitle,
        notesCount: notesCountMap[s.$id] ?? 0,
        createdAt: s.createdAt,
      })),
      badges: badgesRaw.slice(0, 5).map(b => ({
        id: b.$id,
        title: b.title,
        skill: b.skill,
        type: b.type,
        score: b.score,
        mintedAt: b.mintedAt,
        createdAt: b.createdAt,
      })),
      streak: {
        current: currentStreak,
        best: bestStreak,
        last7,
      },
      review: reviewStats
        ? {
            dueToday: reviewStats.dueToday,
            dueNow: reviewStats.dueNow,
            newCards: reviewStats.newAvailableToday,
            reviewedToday: reviewStats.reviewedToday,
            totalCards: reviewStats.total,
            retention30d: reviewStats.retention30d,
            streak: reviewStats.streak,
          }
        : { dueToday: 0, dueNow: 0, newCards: 0, reviewedToday: 0, totalCards: 0, retention30d: null, streak: 0 },
      todayCheckpoints,
      todayGoal: 5, // configurable in future
      recommended,
      activity,
      totalWorkspaces: workspaces.length,
      totalBadges: badgesRaw.length,
      totalQuizAttempts: quizAttempts.length,
    });
  } catch (error) {
    console.error('[dashboard] Error:', error);
    return NextResponse.json({ error: 'Failed to load dashboard' }, { status: 500 });
  }
}
