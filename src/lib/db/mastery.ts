import { supabaseServer, TABLES, mapDoc } from '@/lib/supabase-server';
import type { MasteryFsrsState } from '@/lib/srs/mastery';

export type MasterySource = 'quiz' | 'sandbox_trace' | 'step_verification';

export interface ConceptMastery extends Partial<Omit<MasteryFsrsState, 'stability'>> {
  $id?: string;
  studentId: string;
  conceptId: string;
  workspaceId: string;
  masteryScore: number;     // 0–1
  stability: number;        // FSRS stability parameter (days)
  lastReviewed: string;     // ISO timestamp
  sourceOfMastery: MasterySource;
}

export interface UpsertMasteryInput {
  studentId: string;
  conceptId: string;
  workspaceId: string;
  masteryScore: number;
  stability: number;
  sourceOfMastery: MasterySource;
  /** Full FSRS card state, when the caller scheduled one (see recordMasteryEvidence). */
  fsrs?: Partial<MasteryFsrsState>;
}

export const MASTERY_GATE_THRESHOLD = 0.7;

const FSRS_COLUMNS = ['difficulty', 'reps', 'lapses', 'state', 'due', 'elapsedDays', 'scheduledDays', 'learningSteps'] as const;

/** Postgres / PostgREST codes meaning "column does not exist" (migration 000400 not applied yet). */
function isMissingColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === '42703' || error.code === 'PGRST204' || /column .* does not exist|Could not find the .* column/i.test(error.message ?? '');
}

/** "No unique constraint matching ON CONFLICT" (core migration not applied yet). */
function isMissingConstraint(error: { code?: string } | null): boolean {
  return error?.code === '42P10';
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
}

/**
 * Insert or update the mastery row for (studentId, workspaceId, conceptId).
 * Input shape is stable: quiz/submit calls this with plain score + stability.
 */
export async function upsertMastery(data: UpsertMasteryInput): Promise<ConceptMastery> {
  const base: Record<string, unknown> = {
    studentId: data.studentId,
    conceptId: data.conceptId,
    workspaceId: data.workspaceId,
    masteryScore: clamp01(data.masteryScore),
    stability: Math.max(0, Number(data.stability) || 0),
    lastReviewed: new Date().toISOString(),
    sourceOfMastery: data.sourceOfMastery,
  };
  const withFsrs: Record<string, unknown> = { ...base };
  if (data.fsrs) {
    for (const col of FSRS_COLUMNS) {
      const v = data.fsrs[col];
      if (v !== undefined) withFsrs[col] = v;
    }
  }

  let row = withFsrs;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data: doc, error } = await supabaseServer
      .from(TABLES.CONCEPT_MASTERY)
      .upsert(row, { onConflict: 'studentId,workspaceId,conceptId' })
      .select()
      .single();
    if (!error && doc) return mapDoc<ConceptMastery>(doc);
    if (isMissingColumn(error) && row !== base) { row = base; continue; }
    if (isMissingConstraint(error)) return legacyUpsert(row, data);
    throw new Error(`Failed to save concept mastery: ${error?.message ?? 'unknown error'}`);
  }
  throw new Error('Failed to save concept mastery');
}

/** Pre-migration fallback: look up then update or insert. */
async function legacyUpsert(row: Record<string, unknown>, data: UpsertMasteryInput): Promise<ConceptMastery> {
  const existing = await getMastery(data.studentId, data.conceptId, data.workspaceId);
  const query = existing?.$id
    ? supabaseServer.from(TABLES.CONCEPT_MASTERY).update(row).eq('id', existing.$id)
    : supabaseServer.from(TABLES.CONCEPT_MASTERY).insert(row);
  const { data: doc, error } = await query.select().single();
  if (error || !doc) throw new Error(`Failed to save concept mastery: ${error?.message ?? 'unknown error'}`);
  return mapDoc<ConceptMastery>(doc);
}

/**
 * Mastery for one concept. Pass workspaceId: the same conceptId can exist in
 * several workspaces. Without it, the most recently reviewed row is returned.
 */
export async function getMastery(studentId: string, conceptId: string, workspaceId?: string): Promise<ConceptMastery | null> {
  try {
    let query = supabaseServer
      .from(TABLES.CONCEPT_MASTERY)
      .select('*')
      .eq('studentId', studentId)
      .eq('conceptId', conceptId);
    if (workspaceId) query = query.eq('workspaceId', workspaceId);
    const { data, error } = await query.order('lastReviewed', { ascending: false }).limit(1).maybeSingle();
    if (error || !data) return null;
    return mapDoc<ConceptMastery>(data);
  } catch {
    return null;
  }
}

export async function listMasteryForStudent(studentId: string, workspaceId?: string): Promise<ConceptMastery[]> {
  let query = supabaseServer
    .from(TABLES.CONCEPT_MASTERY)
    .select('*')
    .eq('studentId', studentId);

  if (workspaceId) {
    query = query.eq('workspaceId', workspaceId);
  }

  const { data, error } = await query.order('lastReviewed', { ascending: false }).limit(500);

  if (error || !data) return [];
  return mapDoc<ConceptMastery[]>(data);
}

/**
 * Record one graded signal for a concept and advance its FSRS state.
 * Returns the saved row and the rating the score mapped to.
 */
export async function recordMasteryEvidence(input: {
  studentId: string;
  workspaceId: string;
  conceptId: string;
  rawScore: number;
  sourceOfMastery: MasterySource;
}): Promise<{ mastery: ConceptMastery; rating: number }> {
  const { scheduleMastery } = await import('@/lib/srs/mastery');
  const existing = await getMastery(input.studentId, input.conceptId, input.workspaceId);
  const next = scheduleMastery(existing, input.rawScore);
  const mastery = await upsertMastery({
    studentId: input.studentId,
    conceptId: input.conceptId,
    workspaceId: input.workspaceId,
    masteryScore: next.masteryScore,
    stability: next.fsrs.stability,
    sourceOfMastery: input.sourceOfMastery,
    fsrs: next.fsrs,
  });
  return { mastery, rating: next.rating };
}

/**
 * Check if all prerequisite conceptIds have mastery >= MASTERY_GATE_THRESHOLD.
 * Returns true if student can proceed (gate open), false otherwise.
 */
export async function checkGate(studentId: string, prerequisiteConceptIds: string[], workspaceId?: string): Promise<boolean> {
  if (!prerequisiteConceptIds || prerequisiteConceptIds.length === 0) return true;

  const masteryList = await listMasteryForStudent(studentId, workspaceId);
  const masteryMap = new Map(masteryList.map(m => [m.conceptId, m.masteryScore]));

  return prerequisiteConceptIds.every(id => (masteryMap.get(id) ?? 0) >= MASTERY_GATE_THRESHOLD);
}

/**
 * Build a simple mastery summary string to inject into LLM system prompts.
 */
export function buildMasterySummary(masteryList: ConceptMastery[]): string {
  const weak = masteryList.filter(m => m.masteryScore < 0.4).map(m => m.conceptId);
  const moderate = masteryList.filter(m => m.masteryScore >= 0.4 && m.masteryScore < 0.75).map(m => m.conceptId);
  const strong = masteryList.filter(m => m.masteryScore >= 0.75).map(m => m.conceptId);
  const avgStability = masteryList.length
    ? (masteryList.reduce((s, m) => s + m.stability, 0) / masteryList.length).toFixed(1)
    : 'N/A';
  const now = Date.now();
  const overdue = masteryList
    .filter(m => m.due && new Date(m.due).getTime() < now)
    .map(m => m.conceptId);

  return [
    `## Student Mastery State (${masteryList.length} concepts tracked):`,
    weak.length    ? `Weak (< 40%): ${weak.slice(0, 10).join(', ')}` : null,
    moderate.length ? `Developing (40–75%): ${moderate.slice(0, 10).join(', ')}` : null,
    strong.length  ? `Mastered (> 75%): ${strong.slice(0, 10).join(', ')}` : null,
    overdue.length ? `Due for review (likely fading): ${overdue.slice(0, 10).join(', ')}` : null,
    `Avg FSRS stability: ${avgStability} days`,
  ].filter(Boolean).join('\n');
}
