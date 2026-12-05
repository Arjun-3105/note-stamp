import { supabaseServer, TABLES, mapDoc } from '@/lib/supabase-server';

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface QuizAttempt {
  $id: string;
  sourceId: string;
  userId: string;
  questions: string; // JSON stringified QuizQuestion[]
  answers: string;   // JSON stringified number[]
  score: number;
  passed: boolean;
  takenAt: string;
}

export interface CreateQuizAttemptInput {
  sourceId: string;
  userId: string;
  questions: QuizQuestion[];
  answers: number[];
  score: number;
}

export async function createQuizAttempt(data: CreateQuizAttemptInput): Promise<QuizAttempt> {
  const { data: doc, error } = await supabaseServer
    .from(TABLES.QUIZ_ATTEMPTS)
    .insert({
      sourceId: data.sourceId,
      userId: data.userId,
      questions: JSON.stringify(data.questions),
      answers: JSON.stringify(data.answers),
      score: data.score,
      passed: data.score >= 80,
      takenAt: new Date().toISOString(),
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to create quiz attempt: ${error.message}`);
  return mapDoc<QuizAttempt>(doc);
}

export async function getQuizAttempt(attemptId: string): Promise<QuizAttempt | null> {
  try {
    const { data, error } = await supabaseServer
      .from(TABLES.QUIZ_ATTEMPTS)
      .select('*')
      .eq('id', attemptId)
      .maybeSingle();

    if (error || !data) return null;
    return mapDoc<QuizAttempt>(data);
  } catch {
    return null;
  }
}

export async function listQuizAttemptsBySource(sourceId: string): Promise<QuizAttempt[]> {
  const { data, error } = await supabaseServer
    .from(TABLES.QUIZ_ATTEMPTS)
    .select('*')
    .eq('sourceId', sourceId)
    .order('takenAt', { ascending: false });

  if (error || !data) return [];
  return mapDoc<QuizAttempt[]>(data);
}

export async function listQuizAttemptsByUser(
  userId: string,
  sourceId?: string
): Promise<QuizAttempt[]> {
  let query = supabaseServer
    .from(TABLES.QUIZ_ATTEMPTS)
    .select('*')
    .eq('userId', userId);

  if (sourceId) {
    query = query.eq('sourceId', sourceId);
  }

  const { data, error } = await query.order('takenAt', { ascending: false });

  if (error || !data) return [];
  return mapDoc<QuizAttempt[]>(data);
}

export async function getHighestQuizScore(sourceId: string, userId: string): Promise<number> {
  const { data, error } = await supabaseServer
    .from(TABLES.QUIZ_ATTEMPTS)
    .select('score')
    .eq('sourceId', sourceId)
    .eq('userId', userId)
    .order('score', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return 0;
  return data.score;
}

export function parseQuizQuestions(attempt: QuizAttempt): QuizQuestion[] {
  try { return JSON.parse(attempt.questions); } catch { return []; }
}

export function parseQuizAnswers(attempt: QuizAttempt): number[] {
  try { return JSON.parse(attempt.answers); } catch { return []; }
}

/* ─── Server-held quizzes (answer key never leaves the server) ───────── */

export interface StoredQuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  difficulty?: string;
  concept?: string;
  chunkLabel?: string;
}

export interface StoredAssignment {
  title: string;
  description: string;
  track: string;
  requirements: string[];
  checkpoints: string[];
  hint: string;
  starterIdea: string;
  sandboxHint: string;
}

export interface StoredQuiz {
  $id: string;
  userId: string;
  sourceId: string;
  workspaceId?: string | null;
  topic?: string | null;
  questions: StoredQuizQuestion[];
  assignment: StoredAssignment | null;
  isCoding: boolean;
  status: 'open' | 'submitted' | 'expired';
  attemptId?: string | null;
  expiresAt: string;
  createdAt: string;
  submittedAt?: string | null;
}

export async function createQuiz(data: {
  userId: string;
  sourceId: string;
  workspaceId?: string;
  topic?: string;
  questions: StoredQuizQuestion[];
  assignment: StoredAssignment | null;
  isCoding: boolean;
}): Promise<StoredQuiz> {
  const { data: doc, error } = await supabaseServer
    .from(TABLES.QUIZZES)
    .insert({
      userId: data.userId,
      sourceId: data.sourceId,
      workspaceId: data.workspaceId ?? null,
      topic: data.topic ?? null,
      questions: data.questions,
      assignment: data.assignment,
      isCoding: data.isCoding,
      status: 'open',
    })
    .select()
    .single();
  if (error) throw new Error(`Failed to store quiz: ${error.message}`);
  return mapDoc<StoredQuiz>(doc);
}

export async function getQuizForUser(quizId: string, userId: string): Promise<StoredQuiz | null> {
  const { data, error } = await supabaseServer
    .from(TABLES.QUIZZES)
    .select('*')
    .eq('id', quizId)
    .eq('userId', userId)
    .maybeSingle();
  if (error || !data) return null;
  return mapDoc<StoredQuiz>(data);
}

/**
 * Atomically move an open, unexpired quiz to `submitted`. Returns null when
 * the quiz was already submitted (double submit) or has expired.
 */
export async function claimQuizSubmission(quizId: string, userId: string): Promise<StoredQuiz | null> {
  const now = new Date().toISOString();
  const { data, error } = await supabaseServer
    .from(TABLES.QUIZZES)
    .update({ status: 'submitted', submittedAt: now })
    .eq('id', quizId)
    .eq('userId', userId)
    .eq('status', 'open')
    .gt('expiresAt', now)
    .select()
    .maybeSingle();
  if (error || !data) return null;
  return mapDoc<StoredQuiz>(data);
}

/**
 * Undo claimQuizSubmission when grading could not be recorded, so a database
 * hiccup does not burn the learner's only attempt. Only reopens a quiz that
 * has no attempt attached.
 */
export async function reopenQuizSubmission(quizId: string, userId: string): Promise<void> {
  const { error } = await supabaseServer
    .from(TABLES.QUIZZES)
    .update({ status: 'open', submittedAt: null })
    .eq('id', quizId)
    .eq('userId', userId)
    .eq('status', 'submitted')
    .is('attemptId', null);
  if (error) console.error('[quizzes] reopen failed:', error.message);
}

export async function setQuizAttempt(quizId: string, attemptId: string): Promise<void> {
  const { error } = await supabaseServer.from(TABLES.QUIZZES).update({ attemptId }).eq('id', quizId);
  if (error) console.error('[quizzes] could not link attempt', attemptId, 'to quiz', quizId, error.message);
}

export async function createQuizAttemptForQuiz(data: CreateQuizAttemptInput & { quizId: string }): Promise<QuizAttempt> {
  const { data: doc, error } = await supabaseServer
    .from(TABLES.QUIZ_ATTEMPTS)
    .insert({
      sourceId: data.sourceId,
      userId: data.userId,
      quizId: data.quizId,
      questions: JSON.stringify(data.questions),
      answers: JSON.stringify(data.answers),
      score: data.score,
      passed: data.score >= 80,
      takenAt: new Date().toISOString(),
    })
    .select()
    .single();
  if (error) throw new Error(`Failed to create quiz attempt: ${error.message}`);
  return mapDoc<QuizAttempt>(doc);
}

/* ─── Repo assessments ───────────────────────────────────────────────── */

export interface RepoAssessment {
  $id: string;
  userId: string;
  quizId?: string | null;
  repoUrl: string;
  commitSha?: string | null;
  score: number;
  passed: boolean;
  result: Record<string, unknown>;
  createdAt: string;
}

export async function createRepoAssessment(data: {
  userId: string;
  quizId: string;
  repoUrl: string;
  commitSha?: string;
  score: number;
  passed: boolean;
  result: Record<string, unknown>;
}): Promise<RepoAssessment> {
  const { data: doc, error } = await supabaseServer
    .from(TABLES.REPO_ASSESSMENTS)
    .insert({ ...data, commitSha: data.commitSha ?? null })
    .select()
    .single();
  if (error) throw new Error(`Failed to store repo assessment: ${error.message}`);
  return mapDoc<RepoAssessment>(doc);
}

/** How many repo assessments the user has run against one quiz (caps re-grading lotteries and cost). */
export async function countRepoAssessments(quizId: string, userId: string): Promise<number> {
  const { count, error } = await supabaseServer
    .from(TABLES.REPO_ASSESSMENTS)
    .select('id', { count: 'exact', head: true })
    .eq('quizId', quizId)
    .eq('userId', userId);
  if (error) throw new Error(`Failed to count repo assessments: ${error.message}`);
  return count ?? 0;
}

/** Latest passing assessment for a quiz, or the latest overall when none passed. */
export async function getBestRepoAssessment(quizId: string, userId: string): Promise<RepoAssessment | null> {
  const { data, error } = await supabaseServer
    .from(TABLES.REPO_ASSESSMENTS)
    .select('*')
    .eq('quizId', quizId)
    .eq('userId', userId)
    .order('passed', { ascending: false })
    .order('createdAt', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return mapDoc<RepoAssessment>(data);
}

export async function getRepoAssessment(id: string): Promise<RepoAssessment | null> {
  const { data } = await supabaseServer.from(TABLES.REPO_ASSESSMENTS).select('*').eq('id', id).maybeSingle();
  return data ? mapDoc<RepoAssessment>(data) : null;
}
