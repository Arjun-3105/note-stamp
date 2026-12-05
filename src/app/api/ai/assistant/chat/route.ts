/**
 * POST /api/ai/assistant/chat — grounded tutor chat.
 *
 * Request (JSON):
 *   { message, contextType, contextId, mode, style?, focusTopic?: {label, description?}, sessionId? }
 *
 * Response: application/x-ndjson, one JSON event per line:
 *   {"type":"meta","sessionId":"…","citations":[{n,label,sourceId,chunkIndex,…}]}
 *   {"type":"token","text":"…"}            (many)
 *   {"type":"done","messageId":"…"}        or
 *   {"type":"error","message":"…","code":"AI_CREDITS_EXHAUSTED"?}
 *
 * Errors before streaming starts (auth, validation, access, plan limits) are
 * ordinary JSON responses with a non-2xx status.
 */
import { NextRequest, NextResponse, after } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { callAIStreaming, formatAIErrorResponse, isCreditsExhaustedError } from '@/lib/ai';
import { guardAI } from '@/lib/ai-guard';
import { verifyContextAccess } from '@/lib/auth/workspace';
import {
  addMessage,
  findOrCreateChatSession,
  listRecentMessages,
  type AssistantMode,
  type ContextType,
} from '@/lib/db/chat-sessions';
import { buildTutorSystemPrompt, ASSISTANT_MODE_IDS } from '@/lib/assistant/modes';
import { buildTutorContext } from '@/lib/assistant/context-builder';
import { condenseQuery, maybeRefreshSummary, toModelMessages, HISTORY_TURNS } from '@/lib/assistant/history';
import { CHAT_STREAM_CONTENT_TYPE, encodeEvent, type ChatStreamEvent } from '@/lib/assistant/stream-protocol';

export const runtime = 'nodejs';
export const maxDuration = 60;

const Body = z.object({
  message: z.string().trim().min(1).max(8000),
  contextType: z.enum(['source', 'workspace', 'quiz', 'roadmap', 'problem']),
  contextId: z.string().uuid(),
  mode: z.enum(ASSISTANT_MODE_IDS as [AssistantMode, ...AssistantMode[]]),
  style: z.enum(['socratic', 'direct']).optional(),
  focusTopic: z
    .object({ label: z.string().trim().min(1).max(200), description: z.string().max(2000).optional() })
    .nullish(),
  sessionId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request', issues: parsed.error.flatten().fieldErrors }, { status: 400 });
  }
  const body = parsed.data;
  const contextType = body.contextType as ContextType;

  try {
    await verifyContextAccess(contextType, body.contextId, userId);
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const guard = await guardAI(userId, 'assistant');
  if (!guard.ok) return guard.response;

  let session;
  let history;
  let context;
  try {
    session = await findOrCreateChatSession(userId, contextType, body.contextId, body.mode, body.sessionId);
    history = await listRecentMessages(session, HISTORY_TURNS);
    const query = await condenseQuery(body.message, history, {
      userId,
      focus: body.focusTopic?.label,
      signal: req.signal,
    });
    context = await buildTutorContext({ contextType, contextId: body.contextId, userId, query });
    await addMessage(session.$id, 'user', body.message, body.mode, 'text', { userId });
  } catch (error) {
    console.error('[assistant/chat] setup failed', error);
    const { response, status } = formatAIErrorResponse(error, 'Could not prepare the tutor. Please try again.');
    return NextResponse.json(response, { status });
  }

  const systemPrompt = buildTutorSystemPrompt({
    mode: body.mode,
    style: body.style,
    context: context.content,
    focusTopic: body.focusTopic,
    conversationSummary: session.summary,
  });
  const messages = [...toModelMessages(history), { role: 'user' as const, content: body.message }];
  const sessionRef = session;
  const citations = context.citations;

  const upstream = new AbortController();
  const onClientAbort = () => upstream.abort();
  req.signal.addEventListener('abort', onClientAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      let open = true;
      const send = (event: ChatStreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(encodeEvent(event)));
        } catch {
          open = false;
        }
      };

      send({ type: 'meta', sessionId: sessionRef.$id, citations });

      let full = '';
      try {
        await callAIStreaming(
          {
            systemPrompt,
            messages,
            tier: body.mode === 'problem_solver' ? 'mid' : 'fast',
            maxTokens: 900,
            temperature: 0.4,
            timeoutMs: 45_000,
            signal: upstream.signal,
            usage: { userId, route: 'assistant/chat' },
          },
          chunk => {
            full += chunk;
            send({ type: 'token', text: chunk });
          }
        );

        const usedCitations = citations.filter(c => full.includes(`[${c.n}]`));
        const messageId = full.trim()
          ? await addMessage(sessionRef.$id, 'assistant', full, body.mode, 'text', {
              userId,
              citations: usedCitations,
            }).catch(e => {
              console.warn('[assistant/chat] saving reply failed', e);
              return undefined;
            })
          : undefined;
        send({ type: 'done', messageId });
      } catch (error) {
        const aborted = upstream.signal.aborted;
        if (full.trim()) {
          // Keep what the learner already saw, so history stays consistent.
          await addMessage(sessionRef.$id, 'assistant', full + (aborted ? ' …' : ''), body.mode, 'text', {
            userId,
            citations: citations.filter(c => full.includes(`[${c.n}]`)),
          }).catch(() => undefined);
        }
        if (!aborted) {
          console.error('[assistant/chat] stream failed', error);
          if (isCreditsExhaustedError(error)) {
            send({
              type: 'error',
              code: 'AI_CREDITS_EXHAUSTED',
              message: 'The AI provider is out of credits. Add your own API key in Settings or try again later.',
            });
          } else {
            const { response } = formatAIErrorResponse(error, 'The tutor could not answer. Please try again.');
            send({
              type: 'error',
              message: String((response as { error?: string }).error ?? 'The tutor could not answer.'),
              code: (response as { code?: string }).code,
            });
          }
        }
      } finally {
        req.signal.removeEventListener('abort', onClientAbort);
        open = false;
        try {
          controller.close();
        } catch {
          // already closed by a disconnect
        }
      }
    },
    cancel() {
      upstream.abort();
    },
  });

  after(async () => {
    try {
      await maybeRefreshSummary(sessionRef, userId);
    } catch (e) {
      console.warn('[assistant/chat] summary refresh failed', e);
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': CHAT_STREAM_CONTENT_TYPE,
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
