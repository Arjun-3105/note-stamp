/**
 * Embed every source chunk that has no embedding yet.
 *
 *   npx tsx scripts/backfill-embeddings.ts            # all sources
 *   npx tsx scripts/backfill-embeddings.ts <sourceId> # one source
 *
 * Safe to re-run: only rows with a NULL embedding are touched. Use it after
 * configuring an embeddings provider, or after changing EMBEDDINGS_MODEL
 * (clear the old vectors first: UPDATE source_chunks SET embedding = NULL).
 */
import 'dotenv/config';
import { supabaseServer, TABLES } from '../src/lib/supabase-server';
import { embedDocuments, toPgVector } from '../src/lib/embeddings';

const PAGE = 128;

async function main() {
  const onlySource = process.argv[2];
  const titles = new Map<string, string>();
  let done = 0;

  for (;;) {
    let query = supabaseServer
      .from(TABLES.SOURCE_CHUNKS)
      .select('id, sourceId, chunkIndex, text, sectionTitle, headingPath')
      .is('embedding', null)
      .order('sourceId')
      .order('chunkIndex')
      .limit(PAGE);
    if (onlySource) query = query.eq('sourceId', onlySource);
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    if (!rows || rows.length === 0) break;

    for (const id of new Set(rows.map(r => r.sourceId))) {
      if (titles.has(id)) continue;
      const { data } = await supabaseServer.from(TABLES.SOURCES).select('title').eq('id', id).maybeSingle();
      titles.set(id, data?.title ?? '');
    }

    const texts = rows.map(r => {
      const path = Array.isArray(r.headingPath) && r.headingPath.length ? r.headingPath.join(' > ') : r.sectionTitle;
      const title = titles.get(r.sourceId) ?? '';
      return `${title}${path && path !== title ? ` > ${path}` : ''}\n\n${r.text}`;
    });
    const result = await embedDocuments(texts);
    if (!result) {
      console.error('No embeddings provider is configured (see EMBEDDINGS_PROVIDER in .env.example).');
      process.exit(1);
    }

    for (let i = 0; i < rows.length; i += 1) {
      const { error: updateError } = await supabaseServer
        .from(TABLES.SOURCE_CHUNKS)
        .update({ embedding: toPgVector(result.vectors[i]), embeddingModel: result.model })
        .eq('id', rows[i].id);
      if (updateError) throw new Error(updateError.message);
    }
    done += rows.length;
    console.log(`embedded ${done} chunks…`);
  }
  console.log(`Done. ${done} chunks embedded.`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
