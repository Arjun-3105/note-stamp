import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { gradeCard } from '@/lib/srs/service';
import { previewIntervals } from '@/lib/srs/fsrs';
import { srsErrorResponse } from '@/lib/srs/access';

const Body = z.object({
  cardId: z.string().uuid(),
  rating: z.number().int().min(1).max(4),
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
});

/** POST /api/review/grade { cardId, rating: 1|2|3|4, durationMs? } */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

    const card = await gradeCard(userId, parsed.data.cardId, parsed.data.rating, parsed.data.durationMs);
    return NextResponse.json({
      card: {
        id: card.id,
        state: card.state,
        due: card.due,
        stability: card.stability,
        difficulty: card.difficulty,
        reps: card.reps,
        lapses: card.lapses,
        scheduledDays: card.scheduledDays,
        previews: previewIntervals(card),
      },
    });
  } catch (error) {
    return srsErrorResponse(error, 'grade');
  }
}
