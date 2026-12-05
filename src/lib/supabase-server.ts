import { createClient } from '@supabase/supabase-js';

const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';

// Server code must use a privileged key. The anon/publishable key is
// deliberately NOT accepted here: with RLS enabled it cannot read anything,
// and without RLS it would give every visitor the same power as the server.
const rawKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

export const isSupabaseConfigured = Boolean(
  rawUrl && rawKey && rawUrl !== 'https://your-supabase-project.supabase.co'
);

if (!isSupabaseConfigured) {
  console.warn(
    '[Supabase] NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set. Database calls will fail.'
  );
}

export const supabaseServer = createClient(
  isSupabaseConfigured ? rawUrl : 'https://placeholder.supabase.co',
  isSupabaseConfigured ? rawKey : 'placeholder-key',
  { auth: { persistSession: false, autoRefreshToken: false } }
);

export const TABLES = {
  USERS: 'users',
  WORKSPACES: 'workspaces',
  SOURCES: 'sources',
  SOURCE_DOCUMENTS: 'source_documents',
  SOURCE_CHUNKS: 'source_chunks',
  SOURCE_PAGES: 'source_pages',
  SOURCE_ARTIFACTS: 'source_artifacts',
  NOTES: 'notes',
  FLASHCARD_SETS: 'flashcard_sets',
  QUIZ_ATTEMPTS: 'quiz_attempts',
  QUIZZES: 'quizzes',
  REPO_ASSESSMENTS: 'repo_assessments',
  BADGES: 'badges',
  USAGE_LOG: 'usage_log',
  CHAT_SESSIONS: 'chat_sessions',
  CHAT_MESSAGES: 'chat_messages',
  SANDBOX_TRACES: 'sandbox_traces',
  MATH_ATTEMPTS: 'math_attempts',
  CONCEPT_MASTERY: 'concept_mastery',
  USER_PROGRESS: 'user_progress',
  REVIEW_CARDS: 'review_cards',
  REVIEW_LOGS: 'review_logs',
  WALLET_NONCES: 'wallet_nonces',
} as const;

/**
 * Helper to map Supabase row object with `id` to `$id` for compatibility
 * with existing LearnLoop interfaces.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapDoc<T>(row: any): T {
  if (!row) return row;
  if (Array.isArray(row)) {
    return row.map(r => mapDoc(r)) as unknown as T;
  }
  const { id, ...rest } = row;
  return {
    ...rest,
    $id: id,
  } as unknown as T;
}
