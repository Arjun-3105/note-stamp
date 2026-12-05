/**
 * Central AI caller. All OpenRouter and Gemini requests go through here.
 *
 * - Tiered model routing (budget / fast / mid / smart) with a fallback model.
 * - Direct Gemini API as a last-resort provider.
 * - Per-attempt timeouts, bounded retries with jittered backoff on 429/5xx,
 *   and no pointless retries on deterministic 4xx errors.
 * - Multi-turn `messages`, abort signals, and optional usage metering.
 * - Bring-your-own-key via header, cookie or explicit option.
 */
import { readSseData } from '@/lib/sse';

export const MODELS = {
  budget: process.env.OPENROUTER_MODEL_BUDGET || process.env.GEMINI_MODEL || 'google/gemini-3.1-flash-lite',
  fast: process.env.OPENROUTER_MODEL_FAST || 'deepseek/deepseek-v4-flash',
  mid: process.env.OPENROUTER_MODEL_MID || 'anthropic/claude-haiku-4-5',
  smart: process.env.OPENROUTER_MODEL_SMART || 'anthropic/claude-sonnet-4-6',
  fallback: process.env.OPENROUTER_MODEL_FALLBACK || 'openai/gpt-4o-mini',
} as const;

export type ModelTier = keyof typeof MODELS;

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_TIMEOUT_MS: Record<ModelTier, number> = {
  budget: 30_000,
  fast: 45_000,
  mid: 60_000,
  smart: 90_000,
  fallback: 45_000,
};
const MAX_RETRIES = 2;

export class AICreditsExhaustedError extends Error {
  readonly code = 'AI_CREDITS_EXHAUSTED' as const;
  readonly status = 402;
  readonly isCreditsExhausted = true;

  constructor(message?: string) {
    super(
      message ||
        'AI service ran out of credits or quota limit reached. Please add your own OpenRouter or Gemini API key in Settings to continue.'
    );
    this.name = 'AICreditsExhaustedError';
  }
}

export class AIProviderError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) {
    super(message);
    this.name = 'AIProviderError';
  }
}

export function maskKey(key?: string | null): string {
  if (!key) return '';
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 6)}••••••••${trimmed.slice(-4)}`;
}

const CREDIT_PHRASES = [
  'requires more credits',
  'account balance is too low',
  'insufficient credits',
  'resource has been exhausted',
  'resource_exhausted',
  'balance is too low',
  'ran out of cred',
  'out of credits',
  'quota',
];

export function isCreditsOrQuotaError(status: number, messageOrBody: string): boolean {
  if (status === 402) return true;
  const lower = (messageOrBody || '').toLowerCase();
  if (status === 429 && /credit|quota|balance|exhausted|too low/.test(lower)) return true;
  return CREDIT_PHRASES.slice(0, -1).some(p => lower.includes(p));
}

export function isCreditsExhaustedError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof AICreditsExhaustedError) return true;
  if (typeof error === 'object' && error !== null) {
    const e = error as Record<string, unknown>;
    if (e.code === 'AI_CREDITS_EXHAUSTED' || e.isCreditsExhausted === true) return true;
  }
  const msg = String(error instanceof Error ? error.message : error).toLowerCase();
  return CREDIT_PHRASES.some(p => msg.includes(p)) || msg.includes('ai_credits_exhausted');
}

export function formatAIErrorResponse(error: unknown, fallbackMessage = 'Failed to execute AI request') {
  if (isCreditsExhaustedError(error)) {
    return {
      response: {
        error:
          'AI service ran out of credits or quota limit reached. Please add your own OpenRouter or Gemini API key in Settings to continue.',
        code: 'AI_CREDITS_EXHAUSTED',
        isCreditsExhausted: true,
      },
      status: 402,
    };
  }
  if (error instanceof AIQuotaError) {
    return {
      response: { error: error.message, code: error.code, isCreditsExhausted: false },
      status: error.status,
    };
  }
  // Never leak raw provider bodies to the client.
  const isTimeout = error instanceof Error && /timed out|timeout|aborted/i.test(error.message);
  return {
    response: {
      error: isTimeout ? 'The AI provider took too long to respond. Please try again.' : fallbackMessage,
      code: isTimeout ? 'AI_TIMEOUT' : 'AI_ERROR',
      isCreditsExhausted: false,
    },
    status: isTimeout ? 504 : 500,
  };
}

/** Thrown by the usage guard when a plan limit or rate limit is hit. */
export class AIQuotaError extends Error {
  constructor(message: string, readonly code: 'RATE_LIMITED' | 'PLAN_LIMIT', readonly status = 429) {
    super(message);
    this.name = 'AIQuotaError';
  }
}

export interface Tool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AIUsageContext {
  userId: string;
  route: string;
}

export interface AICallOptions {
  systemPrompt: string;
  /** Single-turn user prompt. Ignored when `messages` is given. */
  userPrompt?: string;
  /** Multi-turn conversation (without the system prompt). */
  messages?: AIMessage[];
  jsonMode?: boolean;
  maxTokens?: number;
  temperature?: number;
  tier?: ModelTier;
  tools?: Tool[];
  toolChoice?: 'auto' | 'none' | { type: 'function'; function: { name: string } };
  timeoutMs?: number;
  signal?: AbortSignal;
  /** When set, the call is written to usage_log (fire-and-forget). */
  usage?: AIUsageContext;
  customKeys?: {
    openRouterApiKey?: string;
    geminiApiKey?: string;
  };
}

export interface AIResponse {
  content: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cached: boolean;
}

/**
 * Resolves the effective API keys, checking options, request cookies/headers, and env variables.
 */
export async function getEffectiveApiKeys(customKeys?: { openRouterApiKey?: string; geminiApiKey?: string }) {
  let openRouterKey = customKeys?.openRouterApiKey?.trim();
  let geminiKey = customKeys?.geminiApiKey?.trim();

  if (!openRouterKey || !geminiKey) {
    try {
      const { cookies, headers } = await import('next/headers');
      const cookieStore = await cookies();
      const headerList = await headers();

      if (!openRouterKey) {
        openRouterKey =
          headerList.get('x-openrouter-key')?.trim() || cookieStore.get('user_openrouter_key')?.value?.trim() || undefined;
      }
      if (!geminiKey) {
        geminiKey = headerList.get('x-gemini-key')?.trim() || cookieStore.get('user_gemini_key')?.value?.trim() || undefined;
      }
    } catch {
      // Outside a request (build, background job): env keys only.
    }
  }

  const defaultOpenRouterKey = process.env.OPENROUTER_API_KEY?.trim() || '';
  const defaultGeminiKey = process.env.GEMINI_API_KEY?.trim() || '';

  const effectiveOpenRouterKey = openRouterKey || defaultOpenRouterKey;
  const effectiveGeminiKey = geminiKey || defaultGeminiKey;

  return {
    openRouterKey: effectiveOpenRouterKey,
    geminiKey: effectiveGeminiKey,
    isUserOpenRouter: Boolean(openRouterKey && openRouterKey !== defaultOpenRouterKey),
    isUserGemini: Boolean(geminiKey && geminiKey !== defaultGeminiKey),
    hasAnyKey: Boolean(effectiveOpenRouterKey || effectiveGeminiKey),
  };
}

function buildMessages(options: AICallOptions): AIMessage[] {
  const convo = options.messages?.length
    ? options.messages.filter(m => m.role !== 'system')
    : [{ role: 'user' as const, content: options.userPrompt ?? '' }];
  return [{ role: 'system', content: options.systemPrompt }, ...convo];
}

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function backoffMs(attempt: number, retryAfterHeader?: string | null): number {
  const retryAfter = Number(retryAfterHeader);
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, 8000);
  return Math.min(500 * 2 ** attempt, 4000) + Math.floor(Math.random() * 250);
}

function attemptSignal(timeoutMs: number, outer?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return outer ? AbortSignal.any([outer, timeout]) : timeout;
}

function recordUsage(options: AICallOptions, result: AIResponse, startedAt: number) {
  if (!options.usage) return;
  void import('@/lib/db/usage')
    .then(({ logUsage }) =>
      logUsage({
        userId: options.usage!.userId,
        route: options.usage!.route,
        model: result.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cached: result.cached,
        durationMs: Date.now() - startedAt,
      })
    )
    .catch(() => {});
}

/** One OpenRouter request with retries for transient failures. */
async function openRouterRequest(
  key: string,
  body: Record<string, unknown>,
  options: AICallOptions,
  timeoutMs: number
): Promise<Response> {
  let lastError: AIProviderError | null = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    if (options.signal?.aborted) throw new Error('Request aborted');
    let response: Response;
    try {
      response = await fetch(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'https://notestamp.com',
          'X-Title': 'LearnLoop',
        },
        body: JSON.stringify(body),
        signal: attemptSignal(timeoutMs, options.signal),
      });
    } catch (err) {
      if (options.signal?.aborted) throw err;
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      lastError = new AIProviderError(timedOut ? 'OpenRouter request timed out' : 'OpenRouter network error', 0, true);
      if (attempt < MAX_RETRIES) await sleep(backoffMs(attempt));
      continue;
    }

    if (response.ok) return response;

    const text = await response.text().catch(() => '');
    if (isCreditsOrQuotaError(response.status, text)) {
      throw new AICreditsExhaustedError();
    }
    const retryable = response.status === 429 || response.status >= 500;
    lastError = new AIProviderError(`OpenRouter ${response.status}: ${text.slice(0, 300)}`, response.status, retryable);
    if (!retryable) throw lastError;
    if (attempt < MAX_RETRIES) await sleep(backoffMs(attempt, response.headers.get('retry-after')));
  }

  throw lastError ?? new AIProviderError('OpenRouter request failed', 0, true);
}

async function callOpenRouter(options: AICallOptions, key: string, model: string): Promise<AIResponse> {
  const tier = options.tier || 'fast';
  const body = {
    model,
    messages: buildMessages(options),
    temperature: options.temperature ?? 0.4,
    max_tokens: options.maxTokens ?? 1024,
    ...(options.jsonMode && { response_format: { type: 'json_object' } }),
    ...(options.tools && { tools: options.tools, tool_choice: options.toolChoice || 'auto' }),
  };
  const response = await openRouterRequest(key, body, options, options.timeoutMs ?? DEFAULT_TIMEOUT_MS[tier]);
  const data = await response.json();

  // OpenRouter can return HTTP 200 with an error object.
  if (data?.error) {
    const message = String(data.error.message || data.error);
    if (isCreditsOrQuotaError(Number(data.error.code) || 0, message)) throw new AICreditsExhaustedError();
    throw new AIProviderError(`OpenRouter error: ${message.slice(0, 300)}`, Number(data.error.code) || 500, true);
  }

  const choice = data?.choices?.[0];
  if (!choice) throw new AIProviderError('OpenRouter returned no choices', 502, true);
  const usage = data.usage || {};
  return {
    content: choice.message?.content || '',
    model: data.model || model,
    inputTokens: usage.prompt_tokens || 0,
    outputTokens: usage.completion_tokens || 0,
    cached: Boolean(usage.prompt_tokens_details?.cached_tokens || usage.cache_read_input_tokens),
  };
}

export async function callAI(options: AICallOptions): Promise<AIResponse> {
  const startedAt = Date.now();
  const { openRouterKey, geminiKey, isUserOpenRouter, isUserGemini } = await getEffectiveApiKeys(options.customKeys);
  const primary = MODELS[options.tier || 'fast'];
  let creditsExhausted = false;
  let lastError: unknown = null;

  if (openRouterKey) {
    for (const model of primary === MODELS.fallback ? [primary] : [primary, MODELS.fallback]) {
      try {
        const result = await callOpenRouter(options, openRouterKey, model);
        recordUsage(options, result, startedAt);
        return result;
      } catch (err) {
        if (options.signal?.aborted) throw err;
        lastError = err;
        if (err instanceof AICreditsExhaustedError) {
          creditsExhausted = true;
          break;
        }
        console.warn(`[ai] ${model} failed:`, err instanceof Error ? err.message : err);
      }
    }
  }

  if (geminiKey) {
    try {
      const result = await callGemini(options, geminiKey);
      recordUsage(options, result, startedAt);
      return result;
    } catch (err) {
      lastError = err;
      if (isCreditsOrQuotaError(429, String(err))) creditsExhausted = true;
      console.warn('[ai] Gemini fallback failed:', err instanceof Error ? err.message : err);
    }
  }

  if (creditsExhausted) {
    throw new AICreditsExhaustedError(
      isUserOpenRouter || isUserGemini
        ? 'Your configured API key ran out of credits or hit its quota. Please update your API key in Settings.'
        : undefined
    );
  }
  if (lastError) throw lastError;
  throw new Error('No AI provider is configured. Add an OpenRouter or Gemini API key in Settings.');
}

export async function callAIStreaming(
  options: AICallOptions,
  onChunk: (chunk: string) => void
): Promise<AIResponse> {
  const startedAt = Date.now();
  const { openRouterKey, geminiKey, isUserOpenRouter, isUserGemini } = await getEffectiveApiKeys(options.customKeys);
  const tier = options.tier || 'fast';
  let creditsExhausted = false;
  let lastError: unknown = null;

  if (openRouterKey) {
    for (const model of [MODELS[tier], MODELS.fallback]) {
      let emitted = false;
      try {
        const response = await openRouterRequest(
          openRouterKey,
          {
            model,
            messages: buildMessages(options),
            temperature: options.temperature ?? 0.4,
            max_tokens: options.maxTokens ?? 1024,
            stream: true,
            stream_options: { include_usage: true },
          },
          options,
          options.timeoutMs ?? DEFAULT_TIMEOUT_MS[tier]
        );
        if (!response.body) throw new AIProviderError('OpenRouter stream had no body', 502, true);

        let content = '';
        let inputTokens = 0;
        let outputTokens = 0;
        for await (const data of readSseData(response.body)) {
          if (data === '[DONE]') break;
          let json: Record<string, any>;
          try {
            json = JSON.parse(data);
          } catch {
            continue;
          }
          if (json.error) throw new AIProviderError(String(json.error.message || 'stream error'), 502, !emitted);
          const token: string = json.choices?.[0]?.delta?.content || '';
          if (token) {
            content += token;
            emitted = true;
            onChunk(token);
          }
          if (json.usage) {
            inputTokens = json.usage.prompt_tokens || 0;
            outputTokens = json.usage.completion_tokens || 0;
          }
        }
        const result = { content, model, inputTokens, outputTokens, cached: false };
        recordUsage(options, result, startedAt);
        return result;
      } catch (err) {
        if (options.signal?.aborted) throw err;
        // Once tokens reached the user we cannot transparently switch model.
        if (emitted) throw err;
        lastError = err;
        if (err instanceof AICreditsExhaustedError) {
          creditsExhausted = true;
          break;
        }
        console.warn(`[ai] streaming ${model} failed:`, err instanceof Error ? err.message : err);
      }
    }
  }

  if (geminiKey) {
    try {
      const result = await callGeminiStreaming(options, onChunk, geminiKey);
      recordUsage(options, result, startedAt);
      return result;
    } catch (err) {
      lastError = err;
      if (isCreditsOrQuotaError(429, String(err))) creditsExhausted = true;
    }
  }

  if (creditsExhausted) {
    throw new AICreditsExhaustedError(
      isUserOpenRouter || isUserGemini ? 'Your configured API key ran out of credits or hit its quota.' : undefined
    );
  }
  if (lastError) throw lastError;
  throw new Error('AI streaming failed: no provider is configured.');
}

/** Rough per-call cost estimate for dashboards (USD). */
export function estimateCost(model: string, inputTokens: number, outputTokens: number): number {
  const pricing: Record<string, { input: number; output: number }> = {
    [MODELS.budget]: { input: 0.1 / 1e6, output: 0.4 / 1e6 },
    [MODELS.fast]: { input: 0.3 / 1e6, output: 2.5 / 1e6 },
    [MODELS.mid]: { input: 1.0 / 1e6, output: 5.0 / 1e6 },
    [MODELS.smart]: { input: 3.0 / 1e6, output: 15.0 / 1e6 },
  };
  const rates = pricing[model] || { input: 0.5 / 1e6, output: 1.5 / 1e6 };
  return inputTokens * rates.input + outputTokens * rates.output;
}

/* ─── Gemini (direct) ─────────────────────────────────────────────────── */

function geminiModel(): string {
  const configured = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  // GEMINI_MODEL is sometimes set to an OpenRouter id like "google/gemini-x".
  return configured.replace(/^google\//, '');
}

function geminiBody(options: AICallOptions) {
  const convo = buildMessages(options).filter(m => m.role !== 'system');
  return {
    systemInstruction: { parts: [{ text: options.systemPrompt }] },
    contents: convo.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: {
      temperature: options.temperature ?? 0.4,
      maxOutputTokens: options.maxTokens ?? 1024,
      ...(options.jsonMode && { responseMimeType: 'application/json' }),
    },
  };
}

async function callGemini(options: AICallOptions, apiKey: string): Promise<AIResponse> {
  const model = geminiModel();
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(geminiBody(options)),
      signal: attemptSignal(options.timeoutMs ?? DEFAULT_TIMEOUT_MS[options.tier || 'fast'], options.signal),
    }
  );
  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`Gemini API error (${response.status}): ${errorText.slice(0, 300)}`);
  }
  const data = await response.json();
  const parts: Array<{ text?: string }> = data.candidates?.[0]?.content?.parts || [];
  const usage = data.usageMetadata || {};
  return {
    content: parts.map(p => p.text || '').join(''),
    model: `${model} (direct)`,
    inputTokens: usage.promptTokenCount || 0,
    outputTokens: usage.candidatesTokenCount || 0,
    cached: Boolean(usage.cachedContentTokenCount),
  };
}

async function callGeminiStreaming(
  options: AICallOptions,
  onChunk: (chunk: string) => void,
  apiKey: string
): Promise<AIResponse> {
  const model = geminiModel();
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(geminiBody(options)),
      signal: attemptSignal(options.timeoutMs ?? DEFAULT_TIMEOUT_MS[options.tier || 'fast'], options.signal),
    }
  );
  if (!response.ok || !response.body) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`Gemini streaming error (${response.status}): ${errorText.slice(0, 300)}`);
  }

  let content = '';
  let inputTokens = 0;
  let outputTokens = 0;
  for await (const data of readSseData(response.body)) {
    try {
      const json = JSON.parse(data);
      const parts: Array<{ text?: string }> = json.candidates?.[0]?.content?.parts || [];
      const token = parts.map(p => p.text || '').join('');
      if (token) {
        content += token;
        onChunk(token);
      }
      if (json.usageMetadata) {
        inputTokens = json.usageMetadata.promptTokenCount || 0;
        outputTokens = json.usageMetadata.candidatesTokenCount || 0;
      }
    } catch {
      // ignore keep-alives and partial frames
    }
  }
  return { content, model: `${model} (direct)`, inputTokens, outputTokens, cached: false };
}
