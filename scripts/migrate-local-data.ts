/**
 * One-off import of content written by older versions to ./data into Postgres.
 *
 *   npx tsx scripts/migrate-local-data.ts [--dry-run]
 *
 * Reads data/transcripts, data/source-chunks, data/source-pages,
 * data/roadmaps and data/progress. Only sources that still exist in the
 * `sources` table are imported. Chunks are embedded when a provider is set.
 */
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { supabaseServer, TABLES } from '../src/lib/supabase-server';
import {
  saveSourceDocument,
  saveSourceChunks,
  saveSourcePages,
  saveArtifact,
  countSourceChunks,
} from '../src/lib/storage/source-store';
import { embedDocuments, chunkEmbeddingText } from '../src/lib/embeddings';
import type { SourceChunk, ChunkSourcePage } from '../src/lib/source-chunks';

const DATA = path.join(process.cwd(), 'data');
const dryRun = process.argv.includes('--dry-run');

async function readJsonl<T>(file: string): Promise<T[]> {
  try {
    const raw = await fs.readFile(file, 'utf-8');
    return raw.split('\n').filter(Boolean).map(line => JSON.parse(line) as T);
  } catch {
    return [];
  }
}

async function list(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

async function main() {
  const sourceIds = new Set<string>();
  for (const f of await list(path.join(DATA, 'transcripts'))) sourceIds.add(f.replace(/\.txt$/, ''));
  for (const f of await list(path.join(DATA, 'source-chunks'))) sourceIds.add(f.replace(/\.jsonl$/, ''));

  for (const sourceId of sourceIds) {
    const { data: source } = await supabaseServer
      .from(TABLES.SOURCES)
      .select('id, userId, workspaceId, title')
      .eq('id', sourceId)
      .maybeSingle();
    if (!source) {
      console.log(`skip ${sourceId}: no matching source row`);
      continue;
    }
    if ((await countSourceChunks(sourceId)) > 0) {
      console.log(`skip ${sourceId}: already migrated`);
      continue;
    }

    const transcript = await fs.readFile(path.join(DATA, 'transcripts', `${sourceId}.txt`), 'utf-8').catch(() => null);
    const chunks = await readJsonl<SourceChunk>(path.join(DATA, 'source-chunks', `${sourceId}.jsonl`));
    const pages = await readJsonl<ChunkSourcePage>(path.join(DATA, 'source-pages', `${sourceId}.jsonl`));
    console.log(`${dryRun ? '[dry-run] ' : ''}${sourceId} "${source.title}": ${chunks.length} chunks, ${pages.length} pages`);
    if (dryRun) continue;

    if (transcript) await saveSourceDocument(sourceId, source.userId, transcript);
    if (pages.length) await saveSourcePages(sourceId, pages);
    if (chunks.length) {
      const embedded = await embedDocuments(chunks.map(c => chunkEmbeddingText(c, source.title))).catch(() => null);
      await saveSourceChunks(sourceId, chunks, {
        userId: source.userId,
        workspaceId: source.workspaceId,
        embeddings: embedded?.vectors,
        embeddingModel: embedded?.model,
      });
    }
    await supabaseServer.from(TABLES.SOURCES).update({ status: 'ready' }).eq('id', sourceId).eq('status', 'processing');
  }

  // Roadmaps: <id>.json, <id>_detailed.json, <id>_prereqs.json, <id>_prereqs_detailed.json
  for (const file of await list(path.join(DATA, 'roadmaps'))) {
    const m = file.match(/^(.+?)(_prereqs)?(_detailed)?\.json$/);
    if (!m) continue;
    const [, sourceId, prereqs, detailed] = m;
    if (dryRun) {
      console.log(`[dry-run] roadmap ${file}`);
      continue;
    }
    const json = JSON.parse(await fs.readFile(path.join(DATA, 'roadmaps', file), 'utf-8'));
    await saveArtifact(sourceId, prereqs ? 'prereqs' : 'roadmap', json, { key: detailed ? 'detailed' : 'default' });
  }

  // Progress: data/progress/<userId>/<sourceId>.json
  for (const userDir of await list(path.join(DATA, 'progress'))) {
    for (const file of await list(path.join(DATA, 'progress', userDir))) {
      const p = JSON.parse(await fs.readFile(path.join(DATA, 'progress', userDir, file), 'utf-8'));
      if (dryRun) {
        console.log(`[dry-run] progress ${userDir}/${file}`);
        continue;
      }
      await supabaseServer.from(TABLES.USER_PROGRESS).upsert(
        {
          userId: p.userId,
          workspaceId: p.workspaceId,
          sourceId: p.sourceId,
          completedChunks: p.completedChunks ?? [],
          completedPages: p.completedPages ?? [],
          completedTopics: p.completedTopics ?? [],
          totalChunks: p.totalChunks ?? null,
          totalPages: p.totalPages ?? null,
          totalTopics: p.totalTopics ?? null,
        },
        { onConflict: 'userId,sourceId' }
      );
    }
  }
  console.log('Done.');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
