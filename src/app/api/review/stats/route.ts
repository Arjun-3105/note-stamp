import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getStats } from '@/lib/srs/service';
import { resolveScope, srsErrorResponse, tzOffset } from '@/lib/srs/access';

/**
 * GET /api/review/stats?sourceId=|workspaceId=&tz=&days=90
 * Counts by state, due today, retention over 30 days, streak, 7-day forecast
 * and a daily review heatmap.
 */
export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const params = req.nextUrl.searchParams;
    const scope = await resolveScope(params, userId);
    const heatmapDays = Math.min(Math.max(Number(params.get('days')) || 90, 7), 365);
    const stats = await getStats(userId, scope, { tzOffsetMinutes: tzOffset(params), heatmapDays });
    return NextResponse.json({ stats });
  } catch (error) {
    return srsErrorResponse(error, 'stats');
  }
}
