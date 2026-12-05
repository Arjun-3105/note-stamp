/**
 * Guard for every route that spends LLM tokens on the platform's key.
 *
 *   const guard = await guardAI(userId, 'generation');
 *   if (!guard.ok) return guard.response;
 *   ... callAI({ ..., usage: { userId, route: 'flashcards' } })
 *
 * - Per-minute rate limit (Upstash when configured, in-memory otherwise).
 * - Monthly plan quota counted from usage_log. Users on their own API key
 *   (Settings → AI & Keys) are exempt from the quota, since they pay for it.
 * - Quotas can be tuned with env vars, or disabled with ENFORCE_PLAN_LIMITS=false.
 *
 * Usage route naming (the `usage.route` passed to callAI):
 *   assistant/<name>  counts toward the monthly tutor-message quota
 *   internal/<name>   secondary calls; never counted
 *   ingest/<name>     ingestion-time calls; never counted
 *   anything else     counts toward the monthly generation quota
 */
import { NextResponse } from 'next/server';
import { checkAIRateLimit, checkAssistantRateLimit } from '@/lib/ratelimit';
import { getEffectiveApiKeys } from '@/lib/ai';
import { supabaseServer, TABLES } from '@/lib/supabase-server';
import { getPlanLimits } from '@/lib/limits';

export type AIGuardKind = 'assistant' | 'generation';

export type AIGuardResult = { ok: true; byok: boolean } | { ok: false; response: NextResponse };

const ASSISTANT_ROUTE_PREFIX = 'assistant/';

function monthStart(): string {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString();
}

async function monthlyCount(userId: string, kind: AIGuardKind): Promise<number> {
  let query = supabaseServer
    .from(TABLES.USAGE_LOG)
    .select('id', { count: 'exact', head: true })
    .eq('userId', userId)
    .gte('createdAt', monthStart());
  // Secondary calls (map steps, verification passes, ingest-time guides) are
  // logged with an `internal/` or `ingest/` prefix and do not count.
  query =
    kind === 'assistant'
      ? query.like('route', `${ASSISTANT_ROUTE_PREFIX}%`)
      : query
          .not('route', 'like', `${ASSISTANT_ROUTE_PREFIX}%`)
          .not('route', 'like', 'internal/%')
          .not('route', 'like', 'ingest/%');
  const { count, error } = await query;
  if (error) {
    console.warn('[ai-guard] usage count failed:', error.message);
    return 0;
  }
  return count ?? 0;
}

async function userPlan(userId: string): Promise<'free' | 'pro'> {
  const { data } = await supabaseServer.from(TABLES.USERS).select('plan').eq('userId', userId).maybeSingle();
  return data?.plan === 'pro' ? 'pro' : 'free';
}

function limitFor(kind: AIGuardKind, plan: 'free' | 'pro'): number {
  const envKey = `PLAN_${plan.toUpperCase()}_${kind === 'assistant' ? 'ASSISTANT_MESSAGES' : 'AI_CALLS'}_PER_MONTH`;
  const fromEnv = Number(process.env[envKey]);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  const limits = getPlanLimits(plan);
  return kind === 'assistant' ? limits.assistantMessagesPerMonth : limits.aiCallsPerMonth;
}

export async function guardAI(userId: string, kind: AIGuardKind): Promise<AIGuardResult> {
  const rate = kind === 'assistant' ? await checkAssistantRateLimit(userId) : await checkAIRateLimit(userId);
  if (!rate.success) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'You are sending requests too quickly. Please wait a moment.', code: 'RATE_LIMITED', retryAfter: rate.reset },
        { status: 429 }
      ),
    };
  }

  const keys = await getEffectiveApiKeys();
  const byok = keys.isUserOpenRouter || keys.isUserGemini;
  if (byok || process.env.ENFORCE_PLAN_LIMITS === 'false') return { ok: true, byok };

  const plan = await userPlan(userId);
  const [used, limit] = [await monthlyCount(userId, kind), limitFor(kind, plan)];
  if (used >= limit) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error:
            plan === 'free'
              ? `You have used this month's free ${kind === 'assistant' ? 'tutor messages' : 'AI generations'}. Upgrade to Pro, or add your own API key in Settings.`
              : 'You have reached this month\'s AI limit. Add your own API key in Settings to keep going.',
          code: 'PLAN_LIMIT',
          used,
          limit,
        },
        { status: 402 }
      ),
    };
  }
  return { ok: true, byok };
}
