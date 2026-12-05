# Notestamp - AI Study Workspace + Verifiable Credentials

Notestamp (formerly LearnLoop) turns YouTube videos, articles, PDFs and notes into a study workspace. It answers questions with citations that jump to the exact page or video moment, schedules flashcards with FSRS spaced repetition, tutors Socratically, and issues credentials backed by server-graded evidence.

---

## Features

- **Import from anywhere**
  - **YouTube:** captions fetched through YouTube's InnerTube API, chapter-aware chunking, timestamps on every passage. Fallbacks: a transcript API, Gemini watching the video, or a pasted transcript. A video is never imported from its description alone.
  - **Articles:** SSRF-safe fetching, Mozilla Readability with heading structure, code blocks and tables preserved, author/date/language metadata. PDF links, arXiv and GitHub files are handled. JS-heavy pages can fall back to ScrapeGraph or Jina Reader.
  - **PDFs and pasted text**, with page-aware chunking.
- **Grounded tutor**
  - Hybrid retrieval: exact, source-scoped pgvector search fused with OR-semantics Postgres full-text search (RRF), near-duplicate removal, optional Cohere/Jina reranking, neighbour expansion.
  - Structure-aware chunking: sentence-aligned chunks, code blocks and tables kept intact, small sections merged, headings carried into the embedding text.
  - Queries are embedded with the same model family that embedded the source, so switching providers or bringing your own key never mixes vector spaces.
  - Numbered citations that open the cited page, passage or video timestamp.
  - Multi-turn memory with a rolling summary; follow-ups are rewritten into standalone search queries.
  - A learner model (missed quiz concepts, forgotten flashcards, mastery) shapes each answer.
  - Explain or Socratic style; hint modes never hand over the final answer.
  - Ask across every source in a workspace.
- **Study guide per source:** overview, section summaries, key terms and suggested questions, built with map-reduce so long sources are covered end to end.
- **Spaced repetition:** FSRS scheduling (ts-fsrs) with Again/Hard/Good/Easy, real interval previews, a daily due queue across all sources, streaks and a 7-day forecast. Cards cite real passages and are fact-checked against them before they are kept.
- **Certification**
  - Quizzes keep the answer key on the server, shuffle options, and can be submitted once.
  - Coding topics require a repo assessment graded on the server (default branch, pinned commit, prompt-injection fencing).
  - Credentials are minted as soulbound ERC-721 tokens to a wallet the learner proved they own, with Open Badges 3.0-style metadata. A public `/verify/<id>` page checks the chain live.
- **Usage controls:** per-minute rate limits, monthly plan quotas from `usage_log`, bring-your-own-key exemption.

---

## Architecture

```
ingest route ─► extract (youtube.ts / article.ts / pdf-pages.ts)
            ─► pipeline.ts: dedupe ─► source row ─► chunks + embeddings ─► Postgres
            ─► after(): study-guide.ts (map-reduce) ─► source_artifacts

tutor ─► guardAI ─► query rewrite ─► retrieval.ts (match_source_chunks RPC: vector + FTS, RRF)
      ─► prompt with [n] passages + guide + learner model ─► NDJSON stream {meta, token, done}
```

All content lives in Postgres: `source_documents`, `source_chunks` (with `embedding vector(1536)` and a generated `fts` column), `source_pages`, `source_artifacts`, `user_progress`, `review_cards`, `review_logs`, `chat_messages`, `quizzes`, `repo_assessments`. Nothing is written to the local filesystem, so it works on serverless hosts.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full architecture map.

Key modules:

| Path | What it does |
|---|---|
| `src/lib/ingestion/pipeline.ts` | The one ingestion path for every source type |
| `src/lib/ingestion/youtube.ts`, `article.ts`, `safe-fetch.ts` | Extraction and SSRF-safe fetching |
| `src/lib/retrieval.ts`, `src/lib/embeddings.ts`, `src/lib/rerank.ts` | Hybrid search, embedding providers, reranking |
| `src/lib/ingestion/chunker.ts`, `src/lib/source-chunks.ts` | Structure-aware chunking |
| `src/lib/ingestion/limits.ts` | Import size limits |
| `src/lib/ai.ts` | Model tiers, timeouts, retries, streaming, usage metering |
| `src/lib/ai-guard.ts` | Rate limits and plan quotas |
| `src/lib/assistant/` | Tutor context, prompts, conversation memory |
| `src/lib/srs/` | FSRS scheduling and review queue |
| `src/lib/credentials/` | Quiz grading, wallet proof, minting, verification |

---

## Getting Started

### 1. Install

```bash
npm install
```

The repo's `.npmrc` sets `legacy-peer-deps` for the BlockNote/Mantine peers.

### 2. Configure

Copy `.env.example` to `.env` and fill it in. Required: Clerk, `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `OPENROUTER_API_KEY`. Everything else is optional and documented inline. The server refuses the Supabase anon key.

### 3. Set up the database

On a fresh project, run `scripts/setup-db.sql`, then every file in `supabase/migrations/` in filename order. On an existing project, run only the migrations. They are idempotent. They enable row-level security on every table; the app uses the service-role key, which bypasses it.

```bash
npm run db:check                 # confirm the tables exist
npm run db:migrate-local-data    # one-off: import an old ./data folder (use --dry-run first)
npm run db:backfill-embeddings   # embed chunks that have no vector yet
```

### 4. Contract (only for minting)

The server calls `mintSkillNFT(address,string)`, which both the original and the v2 contract provide, so an existing deployment keeps working. Deploy v2 for soulbound tokens, revocation and pausing:

```bash
npx hardhat run scripts/deploy.js --network sepolia
```

Set `CONTRACT_ADDRESS`, `NEXT_PUBLIC_CONTRACT_ADDRESS`, `NEXT_PUBLIC_CHAIN_ID`, `RPC_URL` and `PRIVATE_KEY`. The minter key must hold `MINTER_ROLE` (v2) or be the owner (v1).

### 5. Run

```bash
npm run dev
npm test          # unit tests (node:test via tsx)
npm run typecheck
```

---

## Known limitations

- **YouTube from datacenter IPs.** YouTube often blocks caption requests from cloud IPs. On Vercel, configure `SUPADATA_API_KEY` (or `TRANSCRIPT_API_URL`) and/or `GEMINI_API_KEY` so imports have a fallback. The paste-transcript option always works.
- **Large PDFs.** Vercel caps request bodies at about 4.5 MB. Larger files need a direct-to-storage upload, which is not built yet.
- **Embedding model changes.** Each chunk records the model that embedded it, and queries are embedded with the same model family, so old sources keep working after you change `EMBEDDINGS_MODEL` as long as a key for the old model is still configured. To move everything to the new model, clear `source_chunks.embedding` and run the backfill.
- **Size limits.** Videos over 4 hours, transcripts over 60k words and documents over 400k words are refused with a clear message (see `MAX_*` in `.env.example`). Very long sources are studied through retrieval; the tutor says when it is working from excerpts.
- **Re-chunking.** Sources imported before the chunking upgrade keep their old chunks; re-import a source to get the new ones.
- **Rate limiting** is per-instance unless Upstash is configured.
- **Older quiz attempts** made before server-side grading have no `quizId` and cannot back a mint.
- The Python sandbox runs in the browser on the main thread, and math step checking does not yet handle equations with `=`.

---

## Project structure

- `src/app/(app)/` - signed-in pages: dashboard, import, workspace, flashcards, passport, settings
- `src/app/(workspace)/learn/` - the study view (source, guide, tutor, flashcards, quiz, practice)
- `src/app/verify/` - public credential verification
- `src/app/api/` - route handlers
- `src/lib/` - domain logic (see the table above)
- `supabase/migrations/` - schema migrations
- `contracts/` - `SkillNFT.sol`
- `scripts/` - deploy, schema check, data migration and embedding backfill
