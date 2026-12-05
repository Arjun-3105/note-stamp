import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { updateCard } from '@/lib/srs/service';
import { srsErrorResponse } from '@/lib/srs/access';

const Body = z
  .object({
    suspended: z.boolean().optional(),
    front: z.string().min(1).max(2000).optional(),
    back: z.string().max(4000).optional(),
  })
  .refine(b => b.suspended !== undefined || b.front !== undefined || b.back !== undefined, 'Nothing to update');

/** PATCH /api/review/cards/:id { suspended?, front?, back? } — edit or suspend a card. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'Card not found' }, { status: 404 });

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

    const card = await updateCard(userId, id, parsed.data);
    return NextResponse.json({
      card: { id: card.id, front: card.front, back: card.back, suspended: card.suspended, state: card.state, due: card.due },
    });
  } catch (error) {
    return srsErrorResponse(error, 'cards/patch');
  }
}
