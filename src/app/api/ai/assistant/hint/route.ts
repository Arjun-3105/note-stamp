import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { callAI, formatAIErrorResponse } from '@/lib/ai';
import { guardAI } from '@/lib/ai-guard';
import { verifyContextAccess } from '@/lib/auth/workspace';
import { addMessage, findOrCreateChatSession, type ContextType } from '@/lib/db/chat-sessions';
import { buildTutorContext } from '@/lib/assistant/context-builder';
import { buildTutorSystemPrompt } from '@/lib/assistant/modes';

/**
 * POST /api/ai/assistant/hint
 * { message, contextType: 'quiz'|'source', contextId, questionId?, question? }
 * → { hint, sessionId }
 *
 * Gives one rung of a hint ladder grounded in the source. Never the answer.
 */

const Body = z.object({
  message: z.string().trim().min(1).max(2000),
  contextType: z.enum(['quiz', 'source']),
  contextId: z.string().uuid(),
  questionId: z.union([z.string(), z.number()]).optional(),
  /** Question text, when hinting on a quiz that has not been submitted yet. */
  question: z.string().max(2000).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    const body = parsed.data;
    const contextType = body.contextType as ContextType;

    try {
      await verifyContextAccess(contextType, body.contextId, userId);
    } catch {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const guard = await guardAI(userId, 'assistant');
    if (!guard.ok) return guard.response;

    const session = await findOrCreateChatSession(userId, contextType, body.contextId, 'quiz_hint');
    const context = await buildTutorContext({
      contextType,
      contextId: body.contextId,
      userId,
      query: [body.question, body.message].filter(Boolean).join(' ').slice(0, 1500),
      passageLimit: 5,
      passageChars: 8000,
    });

    const target =
      body.question
        ? `\n\nThe question they are stuck on:\n${body.question}`
        : body.questionId !== undefined
          ? `\n\nThey are stuck on question ${typeof body.questionId === 'number' ? body.questionId + 1 : body.questionId}.`
          : '';

    const response = await callAI({
      systemPrompt: buildTutorSystemPrompt({ mode: 'quiz_hint', context: context.content }),
      userPrompt: `${body.message}${target}`,
      tier: 'fast',
      maxTokens: 350,
      temperature: 0.4,
      usage: { userId, route: 'assistant/hint' },
    });

    await Promise.all([
      addMessage(session.$id, 'user', `${body.message}${target}`, 'quiz_hint', 'text', { userId }),
      addMessage(session.$id, 'assistant', response.content, 'quiz_hint', 'text', { userId }),
    ]).catch(err => console.warn('[assistant/hint] saving messages failed', err));

    return NextResponse.json({ hint: response.content, sessionId: session.$id });
  } catch (error) {
    console.error('[assistant/hint] error', error);
    const { response, status } = formatAIErrorResponse(error, 'Could not get a hint right now.');
    return NextResponse.json(response, { status });
  }
}
