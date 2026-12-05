import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { formatAIErrorResponse } from '@/lib/ai';
import { guardAI } from '@/lib/ai-guard';
import { verifySourceAccess } from '@/lib/auth/workspace';
import { logUsage } from '@/lib/db/usage';
import { getArtifact } from '@/lib/storage/source-store';
import { generateStudyGuide, type StudyGuide } from '@/lib/ingestion/study-guide';

export const runtime = 'nodejs';
export const maxDuration = 120;

/** Ingestion builds the guide in the background; don't race it right after import. */
const INGEST_GRACE_MS = 90_000;

type Params = { params: Promise<{ sourceId: string }> };

async function load(sourceId: string, userId: string) {
  try {
    return await verifySourceAccess(sourceId, userId);
  } catch {
    return null;
  }
}

async function generate(sourceId: string, userId: string, source: { title: string; sourceType: string }, force: boolean) {
  const guard = await guardAI(userId, 'generation');
  if (!guard.ok) return guard.response;
  try {
    const guide = await generateStudyGuide(sourceId, {
      userId,
      title: source.title,
      sourceType: source.sourceType,
      force,
    });
    if (!guide) return NextResponse.json({ error: 'This source has no readable content yet.' }, { status: 404 });
    // generateStudyGuide logs its own calls as ingest/*; count one generation against the plan.
    void logUsage({ userId, route: 'study-guide', model: guide.model });
    return NextResponse.json({ guide, pending: false });
  } catch (error) {
    console.error('[sources/guide] generation failed', error);
    const { response, status } = formatAIErrorResponse(error, 'Could not build the study guide.');
    return NextResponse.json(response, { status });
  }
}

/**
 * GET /api/sources/[sourceId]/guide → { guide: StudyGuide | null, pending: boolean }
 * Returns the cached guide; builds it on demand for older sources.
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { sourceId } = await params;
  const source = await load(sourceId, userId);
  if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });

  const cached = await getArtifact<StudyGuide>(sourceId, 'study_guide').catch(() => null);
  if (cached) return NextResponse.json({ guide: cached, pending: false });

  if (source.status !== 'ready') return NextResponse.json({ guide: null, pending: true });
  const age = Date.now() - new Date(source.createdAt).getTime();
  if (Number.isFinite(age) && age < INGEST_GRACE_MS) return NextResponse.json({ guide: null, pending: true });

  return generate(sourceId, userId, source, false);
}

/** POST /api/sources/[sourceId]/guide { force?: boolean } → regenerate. */
export async function POST(req: NextRequest, { params }: Params) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { sourceId } = await params;
  const source = await load(sourceId, userId);
  if (!source) return NextResponse.json({ error: 'Source not found' }, { status: 404 });
  if (source.status !== 'ready') {
    return NextResponse.json({ error: 'This source is still being imported.' }, { status: 409 });
  }
  const body = (await req.json().catch(() => ({}))) as { force?: unknown };
  return generate(sourceId, userId, source, body.force === true);
}
