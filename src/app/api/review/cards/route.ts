import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { listCards } from '@/lib/srs/service';
import { resolveScope, srsErrorResponse } from '@/lib/srs/access';

/** GET /api/review/cards?sourceId=|workspaceId= — every card with its review state (browse view). */
export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const scope = await resolveScope(req.nextUrl.searchParams, userId);
    if (!scope.sourceId && !scope.workspaceId) {
      return NextResponse.json({ error: 'sourceId or workspaceId required' }, { status: 400 });
    }
    const cards = await listCards(userId, scope);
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
        suspended: c.suspended,
      })),
    });
  } catch (error) {
    return srsErrorResponse(error, 'cards');
  }
}
