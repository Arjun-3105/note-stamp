import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { extractArticle } from '@/lib/ingestion/article';
import { chunkSections, chunkPages } from '@/lib/source-chunks';
import { ingestPreparedSource } from '@/lib/ingestion/pipeline';
import { IngestError, ingestErrorResponse } from '@/lib/ingestion/errors';

export const maxDuration = 120;

const RequestSchema = z.object({
  url: z.string().trim().min(1).max(2048),
  workspaceId: z.string().uuid(),
});

/**
 * POST /api/ingest/url
 * Import a web article, a PDF link, or a raw text/markdown file.
 */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = RequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      throw new IngestError('INVALID_INPUT', 'Provide a web address and choose a workspace.');
    }
    const { url, workspaceId } = parsed.data;

    const article = await extractArticle(url);
    const displayUrl = article.metadata.canonicalUrl ?? article.finalUrl;
    const sections = article.sections;
    const pages = article.pages;

    const result = await ingestPreparedSource(userId, workspaceId, {
      sourceType: 'url',
      title: article.title,
      url: displayUrl,
      document: article.document,
      pages,
      buildChunks: sourceId =>
        pages?.length
          ? chunkPages(sourceId, pages)
          : chunkSections(sourceId, sections ?? [], { documentTitle: article.title }),
      metadata: {
        sourceUrl: article.finalUrl,
        canonicalUrl: article.metadata.canonicalUrl ?? null,
        domain: new URL(article.finalUrl).hostname,
        extractor: article.extractor,
        siteName: article.metadata.siteName ?? null,
        author: article.metadata.byline ?? null,
        publishedAt: article.metadata.publishedAt ?? null,
        description: article.metadata.description?.slice(0, 500) ?? null,
        image: article.metadata.image ?? null,
        language: article.metadata.language ?? 'en',
        sectionCount: sections?.length ?? 0,
        pages: pages?.length ?? undefined,
      },
    });

    return NextResponse.json({
      sourceId: result.source.$id,
      title: result.source.title,
      url: displayUrl,
      chunkCount: result.chunkCount,
      sectionCount: sections?.length ?? 0,
      extractor: article.extractor,
      deduplicated: result.deduplicated,
      message: result.deduplicated ? 'This page is already in the workspace.' : 'URL content imported successfully',
    });
  } catch (error) {
    const { body, status } = ingestErrorResponse(error);
    return NextResponse.json(body, { status });
  }
}
