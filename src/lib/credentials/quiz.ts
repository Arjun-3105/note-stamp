/**
 * Pure quiz helpers: validate generated questions, shuffle options on the
 * server, strip the answer key for the client, and grade against the stored
 * key. No I/O here so it can be unit tested.
 */
import { z } from 'zod';
import type { StoredQuizQuestion, StoredAssignment } from '@/lib/db/quizzes';

export const CERT_THRESHOLD = 80;
export const ASSIGNMENT_PASS_SCORE = 70;
/** Coding topics: theory 70%, practical 30%. */
export const THEORY_WEIGHT = 0.7;

const GeneratedQuestionSchema = z.object({
  id: z.string().optional(),
  question: z.string().trim().min(8).max(1200),
  options: z.array(z.string().trim().min(1).max(500)).length(4),
  correctIndex: z.coerce.number().int().min(0).max(3),
  explanation: z.string().trim().max(3000).optional().default(''),
  difficulty: z.string().optional(),
  concept: z.string().optional(),
  chunkLabel: z.string().optional(),
});

const AssignmentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).default(''),
  track: z.string().trim().max(40).default('fullstack'),
  requirements: z.array(z.string().trim().min(1).max(400)).min(1).max(10),
  checkpoints: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  hint: z.string().max(1000).default(''),
  starterIdea: z.string().max(1000).default(''),
  sandboxHint: z.string().max(1000).default(''),
});

export const GeneratedQuizSchema = z.object({
  isCodingTopic: z.boolean().optional().default(false),
  topic: z.string().optional(),
  honorPledge: z.string().optional(),
  proctoringNotice: z.string().optional(),
  theoryQuiz: z.array(z.unknown()).default([]),
  assignment: z.unknown().optional().nullable(),
});

/** Keep only well-formed, non-duplicate questions with distinct options. */
export function sanitizeQuestions(raw: unknown[]): StoredQuizQuestion[] {
  const seen = new Set<string>();
  const out: StoredQuizQuestion[] = [];
  for (const item of raw) {
    const parsed = GeneratedQuestionSchema.safeParse(item);
    if (!parsed.success) continue;
    const q = parsed.data;
    const key = q.question.toLowerCase().replace(/\W+/g, ' ').trim();
    const distinct = new Set(q.options.map(o => o.toLowerCase().trim()));
    if (seen.has(key) || distinct.size !== 4) continue;
    seen.add(key);
    out.push({
      id: `q${out.length + 1}`,
      question: q.question,
      options: q.options,
      correctIndex: q.correctIndex,
      explanation: q.explanation,
      difficulty: q.difficulty,
      concept: q.concept,
      chunkLabel: q.chunkLabel,
    });
  }
  return out;
}

export function sanitizeAssignment(raw: unknown): StoredAssignment | null {
  if (!raw) return null;
  const parsed = AssignmentSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Fisher-Yates over option indexes; correctIndex follows its option. */
export function shuffleQuestion(q: StoredQuizQuestion, rng: () => number = Math.random): StoredQuizQuestion {
  const order = q.options.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return {
    ...q,
    options: order.map(i => q.options[i]),
    correctIndex: order.indexOf(q.correctIndex),
  };
}

export type PublicQuestion = Pick<StoredQuizQuestion, 'id' | 'question' | 'options' | 'difficulty' | 'concept'>;

/** What the browser is allowed to see before submitting. */
export function toPublicQuestions(questions: StoredQuizQuestion[]): PublicQuestion[] {
  return questions.map(({ id, question, options, difficulty, concept }) => ({ id, question, options, difficulty, concept }));
}

export interface GradedQuestion {
  questionId: string;
  question: string;
  options: string[];
  userAnswer: number;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
  concept?: string;
}

export interface GradeResult {
  correct: number;
  total: number;
  theoryScore: number;
  results: GradedQuestion[];
}

export function gradeQuiz(questions: StoredQuizQuestion[], answers: Record<string, unknown>): GradeResult {
  let correct = 0;
  const results = questions.map(q => {
    const raw = answers?.[q.id];
    const userAnswer = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < q.options.length ? raw : -1;
    const isCorrect = userAnswer === q.correctIndex;
    if (isCorrect) correct += 1;
    return {
      questionId: q.id,
      question: q.question,
      options: q.options,
      userAnswer,
      correctIndex: q.correctIndex,
      isCorrect,
      explanation: q.explanation,
      concept: q.concept,
    };
  });
  const total = questions.length;
  return { correct, total, theoryScore: total ? Math.round((correct / total) * 100) : 0, results };
}

export type AssignmentGate = 'not_required' | 'passed' | 'failed' | 'missing';

/**
 * Final score. For coding topics the practical counts 30% and must pass;
 * without a passing server-side repo assessment the score is capped below
 * the certification threshold.
 */
export function finalScore(
  theoryScore: number,
  isCoding: boolean,
  assessment: { passed: boolean; score: number } | null
): { score: number; gate: AssignmentGate } {
  if (!isCoding) return { score: theoryScore, gate: 'not_required' };
  if (!assessment) return { score: Math.min(Math.round(theoryScore * THEORY_WEIGHT), CERT_THRESHOLD - 1), gate: 'missing' };
  const blended = Math.round(theoryScore * THEORY_WEIGHT + Math.max(0, Math.min(100, assessment.score)) * (1 - THEORY_WEIGHT));
  if (!assessment.passed) return { score: Math.min(blended, CERT_THRESHOLD - 1), gate: 'failed' };
  return { score: blended, gate: 'passed' };
}
