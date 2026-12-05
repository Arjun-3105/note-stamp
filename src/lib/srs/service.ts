/**
 * Spaced-repetition service: persistence, due queue, grading and stats for
 * review_cards / review_logs. Scheduling maths lives in ./fsrs.ts.
 */
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import {
  cardKeyFor,
  isGrade,
  orderQueue,
  previewIntervals,
  schedule,
  State,
  type FsrsFields,
  type ReviewCardRow,
} from '@/lib/srs/fsrs';

export interface CardInput {
  front: string;
  back: string;
  extra?: Record<string, unknown>;
  chunkIndex?: number | null;
  pageStart?: number | null;
  startSeconds?: number | null;
}

export interface QueueScope {
  sourceId?: string;
  workspaceId?: string;
}

export interface QueueCard extends ReviewCardRow {
  /** Milliseconds until due again, per rating 1-4 (real FSRS values). */
  previews: Record<1 | 2 | 3 | 4, number>;
}

export class SrsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'SrsError';
  }
}

export function newCardsPerDay(): number {
  const raw = Number(process.env.SRS_NEW_PER_DAY);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 20;
}

/** Start of the learner's day. `tzOffsetMinutes` is Date#getTimezoneOffset() from the client. */
export function startOfDay(now: Date, tzOffsetMinutes = 0): Date {
  const local = new Date(now.getTime() - tzOffsetMinutes * 60_000);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() + tzOffsetMinutes * 60_000);
}

/* ─── Writes ────────────────────────────────────────────────────────── */

/**
 * Insert or update cards by (userId, sourceId, cardKey). Content columns are
 * updated; FSRS state and `suspended` are never touched for existing cards,
 * so regenerating a deck keeps the learner's review history.
 */
export async function upsertCards(
  userId: string,
  sourceId: string,
  workspaceId: string | null,
  cards: CardInput[]
): Promise<Array<{ id: string; cardKey: string }>> {
  const seen = new Set<string>();
  const rows = [];
  for (const card of cards) {
    const front = card.front.trim();
    const back = card.back.trim();
    if (!front) continue;
    const cardKey = cardKeyFor(front);
    if (seen.has(cardKey)) continue;
    seen.add(cardKey);
    rows.push({
      userId,
      sourceId,
      workspaceId,
      cardKey,
      front: front.slice(0, 2000),
      back: back.slice(0, 4000),
      extra: card.extra ?? null,
      chunkIndex: card.chunkIndex ?? null,
      pageStart: card.pageStart ?? null,
      startSeconds: card.startSeconds ?? null,
    });
  }
  if (rows.length === 0) return [];

  const { data, error } = await supabaseServer
    .from(TABLES.REVIEW_CARDS)
    .upsert(rows, { onConflict: 'userId,sourceId,cardKey' })
    .select('id, cardKey');
  if (error) throw new Error(`Failed to save review cards: ${error.message}`);
  return (data ?? []) as Array<{ id: string; cardKey: string }>;
}

export async function getCard(userId: string, cardId: string): Promise<ReviewCardRow | null> {
  const { data, error } = await supabaseServer
    .from(TABLES.REVIEW_CARDS)
    .select('*')
    .eq('id', cardId)
    .eq('userId', userId)
    .maybeSingle();
  if (error || !data) return null;
  return data as ReviewCardRow;
}

export async function updateCard(
  userId: string,
  cardId: string,
  patch: { suspended?: boolean; front?: string; back?: string }
): Promise<ReviewCardRow> {
  const existing = await getCard(userId, cardId);
  if (!existing) throw new SrsError('Card not found', 404);

  const update: Record<string, unknown> = {};
  if (typeof patch.suspended === 'boolean') update.suspended = patch.suspended;
  if (typeof patch.back === 'string') update.back = patch.back.trim().slice(0, 4000);
  if (typeof patch.front === 'string') {
    const front = patch.front.trim().slice(0, 2000);
    if (!front) throw new SrsError('Front cannot be empty', 400);
    update.front = front;
    // Keep the key stable so the edit is not undone by the next regeneration.
  }
  if (Object.keys(update).length === 0) return existing;

  const { data, error } = await supabaseServer
    .from(TABLES.REVIEW_CARDS)
    .update(update)
    .eq('id', cardId)
    .eq('userId', userId)
    .select('*')
    .single();
  if (error) throw new Error(`Failed to update card: ${error.message}`);
  return data as ReviewCardRow;
}

/**
 * Grade a card. Uses optimistic concurrency (the update only applies if
 * `reps` is unchanged), so a double-click or two open tabs cannot grade the
 * same review twice.
 */
export async function gradeCard(
  userId: string,
  cardId: string,
  rating: number,
  durationMs?: number,
  now = new Date()
): Promise<ReviewCardRow> {
  if (!isGrade(rating)) throw new SrsError('Rating must be 1 (Again), 2 (Hard), 3 (Good) or 4 (Easy)', 400);
  const card = await getCard(userId, cardId);
  if (!card) throw new SrsError('Card not found', 404);
  if (card.suspended) throw new SrsError('Card is suspended', 409);

  const next: FsrsFields = schedule(card, rating, now);

  const { data, error } = await supabaseServer
    .from(TABLES.REVIEW_CARDS)
    .update(next)
    .eq('id', cardId)
    .eq('userId', userId)
    .eq('reps', card.reps)
    .select('*');
  if (error) throw new Error(`Failed to grade card: ${error.message}`);
  if (!data || data.length === 0) throw new SrsError('This card was already reviewed. Refresh the queue.', 409);

  const { error: logError } = await supabaseServer.from(TABLES.REVIEW_LOGS).insert({
    cardId,
    userId,
    rating,
    state: card.state, // state BEFORE this review
    elapsedDays: next.elapsedDays,
    scheduledDays: next.scheduledDays,
    durationMs: typeof durationMs === 'number' ? Math.max(0, Math.min(Math.round(durationMs), 3_600_000)) : null,
    reviewedAt: now.toISOString(),
  });
  if (logError) console.warn('[srs] review log insert failed:', logError.message);

  return data[0] as ReviewCardRow;
}

/* ─── Reads ─────────────────────────────────────────────────────────── */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function scoped(query: any, userId: string, scope: QueueScope) {
  let q = query.eq('userId', userId);
  if (scope.sourceId) q = q.eq('sourceId', scope.sourceId);
  if (scope.workspaceId) q = q.eq('workspaceId', scope.workspaceId);
  return q;
}

/** New cards the learner has already started today (across all decks). */
export async function newIntroducedToday(userId: string, now: Date, tzOffsetMinutes = 0): Promise<number> {
  const { count } = await supabaseServer
    .from(TABLES.REVIEW_LOGS)
    .select('id', { count: 'exact', head: true })
    .eq('userId', userId)
    .eq('state', State.New)
    .gte('reviewedAt', startOfDay(now, tzOffsetMinutes).toISOString());
  return count ?? 0;
}

export async function getDueQueue(
  userId: string,
  scope: QueueScope,
  options: { limit?: number; newLimit?: number; tzOffsetMinutes?: number; now?: Date } = {}
): Promise<{ cards: QueueCard[]; newRemainingToday: number }> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  const newRemainingToday = Math.max(
    0,
    (options.newLimit ?? newCardsPerDay()) - (await newIntroducedToday(userId, now, options.tzOffsetMinutes))
  );

  const [dueRes, newRes] = await Promise.all([
    scoped(supabaseServer.from(TABLES.REVIEW_CARDS).select('*'), userId, scope)
      .eq('suspended', false)
      .neq('state', State.New)
      .lte('due', now.toISOString())
      .order('due', { ascending: true })
      .limit(limit),
    newRemainingToday > 0
      ? scoped(supabaseServer.from(TABLES.REVIEW_CARDS).select('*'), userId, scope)
          .eq('suspended', false)
          .eq('state', State.New)
          .order('createdAt', { ascending: true })
          .limit(Math.min(newRemainingToday, limit))
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (dueRes.error) throw new Error(`Failed to load due cards: ${dueRes.error.message}`);
  if (newRes.error) throw new Error(`Failed to load new cards: ${newRes.error.message}`);

  const ordered = orderQueue([...(dueRes.data as ReviewCardRow[]), ...(newRes.data as ReviewCardRow[])], now, newRemainingToday).slice(0, limit);
  return {
    cards: ordered.map(row => ({ ...row, previews: previewIntervals(row, now) })),
    newRemainingToday,
  };
}

export async function listCards(userId: string, scope: QueueScope, limit = 500): Promise<ReviewCardRow[]> {
  const { data, error } = await scoped(supabaseServer.from(TABLES.REVIEW_CARDS).select('*'), userId, scope)
    .order('createdAt', { ascending: true })
    .limit(limit);
  if (error) return [];
  return data as ReviewCardRow[];
}

export interface ReviewStats {
  total: number;
  suspended: number;
  newCards: number;
  learning: number;
  review: number;
  dueNow: number;
  dueToday: number;
  newAvailableToday: number;
  reviewedToday: number;
  retention30d: number | null;
  streak: number;
  forecast: Array<{ date: string; count: number }>;
  heatmap: Array<{ date: string; count: number }>;
}

function isoDay(d: Date, tzOffsetMinutes: number): string {
  return new Date(d.getTime() - tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export async function getStats(
  userId: string,
  scope: QueueScope,
  options: { tzOffsetMinutes?: number; now?: Date; heatmapDays?: number } = {}
): Promise<ReviewStats> {
  const now = options.now ?? new Date();
  const tz = options.tzOffsetMinutes ?? 0;
  const dayStart = startOfDay(now, tz);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const horizon = new Date(dayStart.getTime() + 7 * 86_400_000);
  const heatmapDays = options.heatmapDays ?? 90;
  const since = new Date(dayStart.getTime() - Math.max(heatmapDays, 30) * 86_400_000);

  const { data: cardRows, error } = await scoped(
    supabaseServer.from(TABLES.REVIEW_CARDS).select('id, state, due, suspended'),
    userId,
    scope
  ).limit(20_000);
  if (error) throw new Error(`Failed to load review stats: ${error.message}`);
  const cards = (cardRows ?? []) as Array<Pick<ReviewCardRow, 'id' | 'state' | 'due' | 'suspended'>>;

  // Logs are only scoped by user; filter to the scoped cards when needed.
  const { data: logRows } = await supabaseServer
    .from(TABLES.REVIEW_LOGS)
    .select('cardId, rating, state, reviewedAt')
    .eq('userId', userId)
    .gte('reviewedAt', since.toISOString())
    .order('reviewedAt', { ascending: false })
    .limit(50_000);
  const scopedIds = scope.sourceId || scope.workspaceId ? new Set(cards.map(c => c.id)) : null;
  const logs = ((logRows ?? []) as Array<{ cardId: string; rating: number; state: number; reviewedAt: string }>).filter(
    l => !scopedIds || scopedIds.has(l.cardId)
  );

  const active = cards.filter(c => !c.suspended);
  const forecastMap = new Map<string, number>();
  for (let i = 0; i < 7; i += 1) forecastMap.set(isoDay(new Date(dayStart.getTime() + i * 86_400_000), tz), 0);
  for (const c of active) {
    if (c.state === State.New) continue;
    const due = new Date(c.due);
    if (due >= horizon) continue;
    const key = due < dayStart ? isoDay(dayStart, tz) : isoDay(due, tz);
    if (forecastMap.has(key)) forecastMap.set(key, (forecastMap.get(key) ?? 0) + 1);
  }

  const reviewedToday = logs.filter(l => new Date(l.reviewedAt) >= dayStart).length;
  const newToday = logs.filter(l => l.state === State.New && new Date(l.reviewedAt) >= dayStart).length;

  const thirtyAgo = new Date(now.getTime() - 30 * 86_400_000);
  const matureReviews = logs.filter(l => l.state === State.Review && new Date(l.reviewedAt) >= thirtyAgo);
  const retention30d = matureReviews.length
    ? Math.round((matureReviews.filter(l => l.rating > 1).length / matureReviews.length) * 1000) / 10
    : null;

  const perDay = new Map<string, number>();
  for (const l of logs) {
    const key = isoDay(new Date(l.reviewedAt), tz);
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  let streak = 0;
  // A streak survives until the end of today even if today is not done yet.
  let cursor = perDay.has(isoDay(dayStart, tz)) ? dayStart : new Date(dayStart.getTime() - 86_400_000);
  while (perDay.has(isoDay(cursor, tz))) {
    streak += 1;
    cursor = new Date(cursor.getTime() - 86_400_000);
  }

  const heatmap: Array<{ date: string; count: number }> = [];
  for (let i = heatmapDays - 1; i >= 0; i -= 1) {
    const key = isoDay(new Date(dayStart.getTime() - i * 86_400_000), tz);
    heatmap.push({ date: key, count: perDay.get(key) ?? 0 });
  }

  const newCount = active.filter(c => c.state === State.New).length;
  return {
    total: cards.length,
    suspended: cards.length - active.length,
    newCards: newCount,
    learning: active.filter(c => c.state === State.Learning || c.state === State.Relearning).length,
    review: active.filter(c => c.state === State.Review).length,
    dueNow: active.filter(c => c.state !== State.New && new Date(c.due) <= now).length,
    dueToday: active.filter(c => c.state !== State.New && new Date(c.due) < dayEnd).length,
    newAvailableToday: Math.min(newCount, Math.max(0, newCardsPerDay() - newToday)),
    reviewedToday,
    retention30d,
    streak,
    forecast: [...forecastMap.entries()].map(([date, count]) => ({ date, count })),
    heatmap,
  };
}
