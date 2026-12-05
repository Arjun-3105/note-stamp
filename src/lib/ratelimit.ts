/**
 * Rate limiting using Upstash Redis.
 * If Upstash env vars are not set, falls back to a per-instance in-memory window.
 */
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

let _redis: Redis | null = null;

function getRedis(): Redis | null {
  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    return null;
  }
  if (!_redis) {
    _redis = Redis.fromEnv();
  }
  return _redis;
}

// 20 requests per minute per user for AI assistant routes
const _assistantLimiter = new Map<string, Ratelimit>();
function getAssistantLimiter(): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
  if (!_assistantLimiter.has('default')) {
    _assistantLimiter.set(
      'default',
      new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(20, '1 m'),
        prefix: 'rl:assistant',
        analytics: true,
      })
    );
  }
  return _assistantLimiter.get('default')!;
}

// 60 requests per minute per user for general AI routes (flashcards, quiz, etc.)
const _aiLimiter = new Map<string, Ratelimit>();
function getAILimiter(): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
  if (!_aiLimiter.has('default')) {
    _aiLimiter.set(
      'default',
      new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(60, '1 m'),
        prefix: 'rl:ai',
        analytics: true,
      })
    );
  }
  return _aiLimiter.get('default')!;
}

export interface RateLimitResult {
  success: boolean;
  remaining: number;
  reset: number;
  limit: number;
}

/**
 * Per-instance sliding window used when Upstash is not configured. It is not
 * shared across serverless instances, so it is a safety net, not a quota.
 */
const memoryWindows = new Map<string, number[]>();
function memoryLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  const hits = (memoryWindows.get(key) ?? []).filter(t => now - t < windowMs);
  const success = hits.length < limit;
  if (success) hits.push(now);
  memoryWindows.set(key, hits);
  if (memoryWindows.size > 10_000) memoryWindows.clear();
  return { success, remaining: Math.max(0, limit - hits.length), reset: (hits[0] ?? now) + windowMs, limit };
}

export async function checkAssistantRateLimit(userId: string): Promise<RateLimitResult> {
  const limiter = getAssistantLimiter();
  if (!limiter) return memoryLimit(`assistant:${userId}`, 20, 60_000);
  const result = await limiter.limit(userId);
  return {
    success: result.success,
    remaining: result.remaining,
    reset: result.reset,
    limit: result.limit,
  };
}

export async function checkAIRateLimit(userId: string): Promise<RateLimitResult> {
  const limiter = getAILimiter();
  if (!limiter) return memoryLimit(`ai:${userId}`, 30, 60_000);
  const result = await limiter.limit(userId);
  return {
    success: result.success,
    remaining: result.remaining,
    reset: result.reset,
    limit: result.limit,
  };
}

