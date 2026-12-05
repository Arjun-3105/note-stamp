import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { recordMasteryEvidence } from '@/lib/db/mastery';
import { verifyWorkspaceAccess } from '@/lib/auth/workspace';
import { RATING_NAME } from '@/lib/srs/mastery';

const RequestSchema = z.object({
  // Optional and only accepted when it is the caller: mastery is always written for the signed-in user.
  studentId: z.string().optional(),
  conceptId: z.string().trim().min(1).max(200),
  workspaceId: z.string().uuid(),
  // Raw score signal, 0–1. Quiz: % / 100. Sandbox: test pass ratio. Maths: steps correct ratio.
  rawScore: z.number().min(0).max(1),
  sourceOfMastery: z.enum(['quiz', 'sandbox_trace', 'step_verification']),
});

/**
 * POST /api/mastery/update
 *
 * Records one graded signal for a concept. The concept is one FSRS card whose
 * full state is persisted, so successive signals advance the real scheduler.
 * Returns { conceptId, masteryScore, stability, rating, due }.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const parsed = RequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }
    const { studentId, conceptId, workspaceId, rawScore, sourceOfMastery } = parsed.data;

    if (studentId && studentId !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    try {
      await verifyWorkspaceAccess(workspaceId, userId);
    } catch {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
    }

    const { mastery, rating } = await recordMasteryEvidence({
      studentId: userId,
      workspaceId,
      conceptId,
      rawScore,
      sourceOfMastery,
    });

    return NextResponse.json({
      conceptId,
      masteryScore: mastery.masteryScore,
      stability: mastery.stability,
      rating: RATING_NAME[rating],
      due: mastery.due ?? null,
    });
  } catch (error) {
    console.error('[mastery/update] error:', error);
    return NextResponse.json({ error: 'Failed to update mastery' }, { status: 500 });
  }
}
