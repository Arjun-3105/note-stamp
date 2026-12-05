import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { formatAIErrorResponse } from '@/lib/ai';
import { guardAI } from '@/lib/ai-guard';
import { verifySourceAccess } from '@/lib/auth/workspace';
import { listNotesBySource } from '@/lib/db/notes';
import { createFlashcardSet, getFlashcardSetBySource, parseFlashcards } from '@/lib/db/flashcards';
import { getSourceChunks } from '@/lib/storage/source-store';
import { generateGroundedFlashcards } from '@/lib/srs/generate';
import { upsertCards, getStats } from '@/lib/srs/service';

export const maxDuration = 120;

const Body = z.object({
  sourceId: z.string().uuid(),
  scope: z.enum(['entire', 'chunk']).default('entire'),
  chunkIndex: z.number().int().min(0).optional(),
  includeNotes: z.boolean().default(true),
});

function stripHtml(input: string): string {
  return input.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * POST /api/flashcards { sourceId, scope?: 'entire'|'chunk', chunkIndex?, includeNotes? }
 * Generates grounded flashcards for the whole source (or one chunk), saves the
 * set, and adds the cards to the learner's spaced-repetition deck.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    const body = parsed.data;

    let source;
    try {
      source = await verifySourceAccess(body.sourceId, userId);
    } catch {
      return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    }
    if (source.status !== 'ready') {
      return NextResponse.json({ error: 'This source is still being imported. Try again in a moment.' }, { status: 409 });
    }

    const allChunks = await getSourceChunks(body.sourceId);
    if (allChunks.length === 0) {
      return NextResponse.json({ error: 'No content found for this source. Try re-importing it.' }, { status: 404 });
    }
    let chunks = allChunks;
    if (body.scope === 'chunk') {
      const chunk = allChunks.find(c => c.chunkIndex === body.chunkIndex);
      if (!chunk) return NextResponse.json({ error: 'That chunk does not exist.' }, { status: 400 });
      chunks = [chunk];
    }

    const guard = await guardAI(userId, 'generation');
    if (!guard.ok) return guard.response;

    let notes = '';
    if (body.includeNotes) {
      try {
        const list = await listNotesBySource(body.sourceId);
        notes = list
          .filter(n => n.userId === userId)
          .map(n => stripHtml(n.content))
          .filter(Boolean)
          .join('\n---\n')
          .slice(0, 4000);
      } catch {}
    }

    const result = await generateGroundedFlashcards({
      userId,
      title: source.title,
      chunks,
      scope: body.scope,
      notes,
    });
    if (result.cards.length === 0) {
      return NextResponse.json(
        { error: 'Could not produce flashcards that are supported by this source. Try a different section.' },
        { status: 422 }
      );
    }

    // Add to the review deck (keeps history for cards whose question is unchanged).
    const saved = await upsertCards(
      userId,
      body.sourceId,
      source.workspaceId,
      result.cards.map(c => ({
        front: c.front!,
        back: c.back ?? '',
        extra: {
          type: c.type,
          concept: c.concept,
          explanation: c.explanation,
          chunkLabel: c.chunkLabel,
          confidenceScore: c.confidenceScore,
          verified: c.verified,
        },
        chunkIndex: c.chunkIndex,
        pageStart: c.pageStart,
        startSeconds: c.startSeconds,
      }))
    );
    const idByKey = new Map(saved.map(s => [s.cardKey, s.id]));
    const { cardKeyFor } = await import('@/lib/srs/fsrs');
    const cards = result.cards.map(c => ({ ...c, reviewCardId: idByKey.get(cardKeyFor(c.front!)) }));

    let setId: string | null = null;
    try {
      const set = await createFlashcardSet({
        sourceId: body.sourceId,
        userId,
        cards,
        promptVersion: 'grounded-v3',
        model: result.model,
      });
      setId = set.$id;
    } catch (e) {
      console.warn('[flashcards] persisting set failed', e);
    }

    return NextResponse.json({
      topic: result.topic,
      cards,
      sourceId: body.sourceId,
      setId,
      generated: result.generated,
      dropped: result.dropped,
      verified: result.verified,
    });
  } catch (error) {
    console.error('[flashcards] error', error);
    const { response, status } = formatAIErrorResponse(error, 'Failed to generate flashcards');
    return NextResponse.json(response, { status });
  }
}

/** GET /api/flashcards?sourceId= — latest generated set plus review-state counts. */
export async function GET(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const sourceId = req.nextUrl.searchParams.get('sourceId');
    if (!sourceId || !z.string().uuid().safeParse(sourceId).success) {
      return NextResponse.json({ error: 'sourceId required' }, { status: 400 });
    }
    let source;
    try {
      source = await verifySourceAccess(sourceId, userId);
    } catch {
      return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    }

    const [set, stats] = await Promise.all([
      getFlashcardSetBySource(sourceId, userId),
      getStats(userId, { sourceId }, { heatmapDays: 7 }).catch(() => null),
    ]);

    return NextResponse.json({
      cards: set ? parseFlashcards(set) : [],
      topic: source.title,
      setId: set?.$id ?? null,
      generatedAt: set?.generatedAt ?? null,
      review: stats
        ? {
            total: stats.total,
            dueNow: stats.dueNow,
            dueToday: stats.dueToday,
            newCards: stats.newCards,
            learning: stats.learning,
            review: stats.review,
            newAvailableToday: stats.newAvailableToday,
          }
        : null,
    });
  } catch (e) {
    console.error('[flashcards] GET error', e);
    return NextResponse.json({ error: 'Failed to load flashcards' }, { status: 500 });
  }
}
