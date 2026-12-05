import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getDueQueue } from '@/lib/srs/service';
import { resolveScope, srsErrorResponse, tzOffset } from '@/lib/srs/access';

/**
 * GET /api/review/queue?sourceId=|workspaceId=&limit=50&tz=<getTimezoneOffset()>
 *
 * Cards to study now: learning/relearning first, then due reviews, then new
 * cards (capped by SRS_NEW_PER_DAY). Each card carries `previews`, the real
 * FSRS interval in milliseconds for ratings 1-4.
 */
export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const params = req.nextUrl.searchParams;
    const scope = await resolveScope(params, userId);
    const limit = Number(params.get('limit')) || 50;
    const { cards, newRemainingToday } = await getDueQueue(userId, scope, { limit, tzOffsetMinutes: tzOffset(params) });

    return NextResponse.json({
      cards: cards.map(c => ({
        id: c.id,
        sourceId: c.sourceId,
        front: c.front,
        back: c.back,
        extra: c.extra,
        chunkIndex: c.chunkIndex,
        pageStart: c.pageStart,
        startSeconds: c.startSeconds,
        state: c.state,
        due: c.due,
        reps: c.reps,
        lapses: c.lapses,
        previews: c.previews,
      })),
      newRemainingToday,
    });
  } catch (error) {
    return srsErrorResponse(error, 'queue');
  }
}
