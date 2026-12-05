import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { extractSectionsFromPlainText, flattenSections, normalizeStructuredText } from '@/lib/ingestion/structured-text';
import { chunkSections } from '@/lib/source-chunks';
import { ingestPreparedSource } from '@/lib/ingestion/pipeline';
import { IngestError, ingestErrorResponse } from '@/lib/ingestion/errors';

export const maxDuration = 120;

const MAX_TEXT_CHARS = 2_000_000;

const RequestSchema = z.object({
  title: z.string().trim().min(1).max(300),
  text: z.string().min(50).max(MAX_TEXT_CHARS),
  workspaceId: z.string().uuid(),
});

/**
 * POST /api/ingest/text
 * Accept pasted text (notes, a transcript, an article body) as a source.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = RequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      throw new IngestError('INVALID_INPUT', 'Provide a title and at least 50 characters of text.');
    }
    const { title, text, workspaceId } = parsed.data;

    const structured = normalizeStructuredText(text);
    const sections = extractSectionsFromPlainText(structured, title);
    const document = flattenSections(sections);

    const result = await ingestPreparedSource(userId, workspaceId, {
      sourceType: 'text',
      title,
      document,
      buildChunks: sourceId => chunkSections(sourceId, sections, { documentTitle: title }),
      metadata: { sourceType: 'text', sectionCount: sections.length, extractor: 'manual' },
    });

    return NextResponse.json({
      sourceId: result.source.$id,
      title: result.source.title,
      sectionCount: sections.length,
      chunkCount: result.chunkCount,
      deduplicated: result.deduplicated,
      message: result.deduplicated ? 'This text is already in the workspace.' : 'Text content added to workspace',
    });
  } catch (error) {
    const { body, status } = ingestErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
