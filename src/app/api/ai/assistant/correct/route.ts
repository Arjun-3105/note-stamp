import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { callAI, formatAIErrorResponse } from '@/lib/ai';
import { guardAI } from '@/lib/ai-guard';
import { verifyContextAccess } from '@/lib/auth/workspace';
import { addMessage, findOrCreateChatSession, type ContextType } from '@/lib/db/chat-sessions';
import { buildTutorContext } from '@/lib/assistant/context-builder';
import { buildTutorSystemPrompt } from '@/lib/assistant/modes';
import { parseAiJson } from '@/lib/json';

/**
 * POST /api/ai/assistant/correct
 * { originalText, contextType, contextId, focusAreas? }
 * → { original, corrected, feedback, improvements[], sessionId }
 *
 * Checks the learner's writing (notes, answers, explanations) against the
 * source passages most relevant to it.
 */

const Body = z.object({
  originalText: z.string().trim().min(1).max(8000),
  contextType: z.enum(['source', 'workspace', 'quiz', 'roadmap']),
  contextId: z.string().uuid(),
  focusAreas: z.array(z.string().max(100)).max(8).optional(),
});

interface CorrectionJson {
  corrected?: string;
  feedback?: string;
  improvements?: unknown;
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    const { originalText, contextId, focusAreas } = parsed.data;
    const contextType = parsed.data.contextType as ContextType;

    try {
      await verifyContextAccess(contextType, contextId, userId);
    } catch {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const guard = await guardAI(userId, 'assistant');
    if (!guard.ok) return guard.response;

    const session = await findOrCreateChatSession(userId, contextType, contextId, 'corrector');
    const context = await buildTutorContext({
      contextType,
      contextId,
      userId,
      query: originalText.slice(0, 1500),
      passageLimit: 6,
      passageChars: 12_000,
    });

    const systemPrompt = `${buildTutorSystemPrompt({ mode: 'corrector', context: context.content })}

OUTPUT FORMAT: reply with JSON only:
{"corrected": "the learner's text with errors fixed, same voice and length",
 "feedback": "2-4 sentences: what was right, what was wrong and why, citing passages as [n]",
 "improvements": ["one short line per specific change"]}`;

    const focus = focusAreas?.length ? `\n\nFocus on: ${focusAreas.join(', ')}` : '';
    const response = await callAI({
      systemPrompt,
      userPrompt: `Check this work against the source:\n\n"""${originalText}"""${focus}`,
      tier: 'mid',
      maxTokens: 1400,
      temperature: 0.2,
      jsonMode: true,
      usage: { userId, route: 'assistant/correct' },
    });

    let json: CorrectionJson = {};
    try {
      json = parseAiJson<CorrectionJson>(response.content);
    } catch {
      json = { corrected: '', feedback: response.content, improvements: [] };
    }
    const correction = {
      original: originalText,
      corrected: typeof json.corrected === 'string' ? json.corrected : '',
      feedback: typeof json.feedback === 'string' ? json.feedback : '',
      improvements: Array.isArray(json.improvements)
        ? json.improvements.filter((x): x is string => typeof x === 'string').slice(0, 12)
        : [],
    };

    const usedCitations = context.citations.filter(c => correction.feedback.includes(`[${c.n}]`));
    await Promise.all([
      addMessage(session.$id, 'user', `Please check:\n${originalText}`, 'corrector', 'text', { userId }),
      addMessage(
        session.$id,
        'assistant',
        [correction.feedback, correction.corrected && `Corrected:\n${correction.corrected}`].filter(Boolean).join('\n\n'),
        'corrector',
        'text',
        { userId, citations: usedCitations }
      ),
    ]).catch(err => console.warn('[assistant/correct] saving messages failed', err));

    return NextResponse.json({ ...correction, citations: usedCitations, sessionId: session.$id });
  } catch (error) {
    console.error('[assistant/correct] error', error);
    const { response, status } = formatAIErrorResponse(error, 'Could not check your work. Please try again.');
    return NextResponse.json(response, { status });
  }
}
