import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { extractPdfPages } from '@/lib/ingestion/pdf-pages';
import { chunkPages } from '@/lib/source-chunks';
import { ingestPreparedSource } from '@/lib/ingestion/pipeline';
import { IngestError, ingestErrorResponse } from '@/lib/ingestion/errors';

export const maxDuration = 120;

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PDF_PAGES = 1500;

/**
 * POST /api/ingest/pdf
 * Extract text page by page from an uploaded PDF.
 *
 * Note: Vercel limits request bodies to about 4.5 MB. Larger PDFs need a
 * direct-to-storage upload; see README "Known limitations".
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const formData = await req.formData().catch(() => null);
    const file = formData?.get('file');
    const workspaceId = formData?.get('workspaceId');
    if (!(file instanceof File) || typeof workspaceId !== 'string' || !workspaceId) {
      throw new IngestError('INVALID_INPUT', 'Upload a PDF file and choose a workspace.');
    }
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      throw new IngestError('UNSUPPORTED_CONTENT', 'The file must be a PDF.');
    }
    if (file.size > MAX_PDF_BYTES) {
      throw new IngestError('TOO_LARGE', 'PDFs up to 25 MB are supported.');
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new IngestError('UNSUPPORTED_CONTENT', 'This file is not a valid PDF.');
    }

    let extracted;
    try {
      extracted = await extractPdfPages(buffer);
    } catch (err) {
      throw new IngestError(
        'UNSUPPORTED_CONTENT',
        'Could not read this PDF. It may be corrupted, encrypted, or a scanned image without text.',
        err instanceof Error ? err.message : String(err)
      );
    }
    if (extracted.pageCount > MAX_PDF_PAGES) {
      throw new IngestError('TOO_LARGE', `PDFs up to ${MAX_PDF_PAGES} pages are supported.`);
    }

    const title = file.name.replace(/\.pdf$/i, '').slice(0, 300) || 'Untitled PDF';
    const result = await ingestPreparedSource(userId, workspaceId, {
      sourceType: 'pdf',
      title,
      document: extracted.fullText,
      pages: extracted.pages,
      buildChunks: sourceId => chunkPages(sourceId, extracted.pages),
      metadata: { pages: extracted.pageCount, fileName: file.name, fileSize: file.size, extractor: 'pdf-parse' },
    });

    return NextResponse.json({
      sourceId: result.source.$id,
      title: result.source.title,
      pageCount: extracted.pageCount,
      chunkCount: result.chunkCount,
      deduplicated: result.deduplicated,
      message: result.deduplicated ? 'This PDF is already in the workspace.' : 'PDF imported successfully',
    });
  } catch (error) {
    const { body, status } = ingestErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
