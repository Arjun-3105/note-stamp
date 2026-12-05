/**
 * Reading progress per user and source, stored in Postgres (user_progress).
 */
import { supabaseServer, TABLES } from '@/lib/supabase-server';

export interface UserProgress {
  userId: string;
  workspaceId: string;
  sourceId: string;
  completedChunks: number[];
  completedPages: number[];
  completedTopics: string[];
  totalChunks?: number;
  totalPages?: number;
  totalTopics?: number;
  updatedAt: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fromRow(row: any): UserProgress {
  return {
    userId: row.userId,
    workspaceId: row.workspaceId,
    sourceId: row.sourceId,
    completedChunks: row.completedChunks ?? [],
    completedPages: row.completedPages ?? [],
    completedTopics: row.completedTopics ?? [],
    totalChunks: row.totalChunks ?? undefined,
    totalPages: row.totalPages ?? undefined,
    totalTopics: row.totalTopics ?? undefined,
    updatedAt: row.updatedAt,
  };
}

export async function getProgress(userId: string, sourceId: string): Promise<UserProgress | null> {
  const { data, error } = await supabaseServer
    .from(TABLES.USER_PROGRESS)
    .select('*')
    .eq('userId', userId)
    .eq('sourceId', sourceId)
    .maybeSingle();
  if (error || !data) return null;
  return fromRow(data);
}

export async function saveProgress(progress: UserProgress): Promise<UserProgress> {
  const row = {
    userId: progress.userId,
    workspaceId: progress.workspaceId,
    sourceId: progress.sourceId,
    completedChunks: Array.from(new Set(progress.completedChunks)).sort((a, b) => a - b),
    completedPages: Array.from(new Set(progress.completedPages)).sort((a, b) => a - b),
    completedTopics: Array.from(new Set(progress.completedTopics)).sort(),
    totalChunks: progress.totalChunks ?? null,
    totalPages: progress.totalPages ?? null,
    totalTopics: progress.totalTopics ?? null,
    updatedAt: new Date().toISOString(),
  };
  const { data, error } = await supabaseServer
    .from(TABLES.USER_PROGRESS)
    .upsert(row, { onConflict: 'userId,sourceId' })
    .select()
    .single();
  if (error) throw new Error(`Failed to save progress: ${error.message}`);
  return fromRow(data);
}

export async function listProgressByWorkspace(userId: string, workspaceId: string): Promise<UserProgress[]> {
  const { data, error } = await supabaseServer
    .from(TABLES.USER_PROGRESS)
    .select('*')
    .eq('userId', userId)
    .eq('workspaceId', workspaceId);
  if (error || !data) return [];
  return data.map(fromRow);
}

export async function listProgressByUser(userId: string): Promise<UserProgress[]> {
  const { data, error } = await supabaseServer
    .from(TABLES.USER_PROGRESS)
    .select('*')
    .eq('userId', userId)
    .order('updatedAt', { ascending: false })
    .limit(500);
  if (error || !data) return [];
  return data.map(fromRow);
}

export function computeProgressStats(progresses: UserProgress[]) {
  let totalChunks = 0, doneChunks = 0, totalPages = 0, donePages = 0, totalTopics = 0, doneTopics = 0;
  for (const p of progresses) {
    totalChunks += p.totalChunks ?? p.completedChunks.length;
    doneChunks += p.completedChunks.length;
    if (p.totalPages) totalPages += p.totalPages;
    donePages += p.completedPages.length;
    if (p.totalTopics) totalTopics += p.totalTopics;
    doneTopics += p.completedTopics.length;
  }
  if (totalPages === 0) totalPages = donePages;
  if (totalTopics === 0) totalTopics = doneTopics;
  return { totalChunks, doneChunks, totalPages, donePages, totalTopics, doneTopics };
}
