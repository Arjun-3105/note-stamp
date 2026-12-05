import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { checkGate, listMasteryForStudent, MASTERY_GATE_THRESHOLD } from '@/lib/db/mastery';
import { getLocalRoadmap } from '@/lib/local-db';
import { verifySourceAccess, verifyWorkspaceAccess } from '@/lib/auth/workspace';

/**
 * GET /api/mastery/gate-check?conceptId=X&sourceId=Y
 *
 * Checks whether the caller's prerequisite concepts for conceptId are all at
 * or above the mastery gate threshold. Prerequisites come from the stored
 * concept map of a source the caller owns; mastery is scoped to that
 * source's workspace.
 */
export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const conceptId = req.nextUrl.searchParams.get('conceptId')?.slice(0, 200);
    const sourceId = req.nextUrl.searchParams.get('sourceId');

    if (!conceptId) {
      return NextResponse.json({ error: 'conceptId is required' }, { status: 400 });
    }

    let prerequisiteIds: string[] = [];
    let workspaceId: string | undefined;
    if (sourceId) {
      let source;
      try {
        source = await verifySourceAccess(sourceId, userId);
      } catch {
        return NextResponse.json({ error: 'Source not found' }, { status: 404 });
      }
      workspaceId = source.workspaceId;
      const roadmap = await getLocalRoadmap(sourceId, false);
      if (roadmap?.edges && Array.isArray(roadmap.edges)) {
        // Edge source → target means "source is a prerequisite of target".
        prerequisiteIds = (roadmap.edges as Array<{ source: string; target: string }>)
          .filter(e => e.target === conceptId)
          .map(e => e.source);
      }
    }

    const [gateOpen, masteryList] = await Promise.all([
      checkGate(userId, prerequisiteIds, workspaceId),
      listMasteryForStudent(userId, workspaceId),
    ]);
    const byConcept = new Map(masteryList.map(m => [m.conceptId, m]));
    const prereqMastery = prerequisiteIds.map(id => {
      const score = byConcept.get(id)?.masteryScore ?? 0;
      return { conceptId: id, masteryScore: score, met: score >= MASTERY_GATE_THRESHOLD };
    });

    return NextResponse.json({
      conceptId,
      gateOpen,
      threshold: MASTERY_GATE_THRESHOLD,
      prerequisites: prereqMastery,
    });
  } catch (error) {
    console.error('[mastery/gate-check] error:', error);
    return NextResponse.json({ error: 'Failed to check gate' }, { status: 500 });
  }
}

/**
 * POST /api/mastery/gate-check { workspaceId? } — the caller's full mastery map.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({})) as { workspaceId?: unknown };
    let workspaceId: string | undefined;
    if (body?.workspaceId !== undefined && body.workspaceId !== null) {
      if (!z.string().uuid().safeParse(body.workspaceId).success) {
        return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
      }
      try {
        await verifyWorkspaceAccess(body.workspaceId as string, userId);
      } catch {
        return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
      }
      workspaceId = body.workspaceId as string;
    }

    const masteryList = await listMasteryForStudent(userId, workspaceId);
    return NextResponse.json({ mastery: masteryList });
  } catch (error) {
    console.error('[mastery/gate-check POST] error:', error);
    return NextResponse.json({ error: 'Failed to fetch mastery' }, { status: 500 });
  }
}
