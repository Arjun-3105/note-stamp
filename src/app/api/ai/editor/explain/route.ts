import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { z } from 'zod';
import { callAI, formatAIErrorResponse } from '@/lib/ai';
import { guardAI } from '@/lib/ai-guard';
import { verifySourceAccess } from '@/lib/auth/workspace';

const Body = z.object({
  text: z.string().trim().min(1).max(6000),
  sourceId: z.string().uuid(),
});

/** POST /api/ai/editor/explain { text, sourceId } → { explanation } */
export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Text and sourceId required' }, { status: 400 });
    const { text, sourceId } = parsed.data;

    try {
      await verifySourceAccess(sourceId, userId);
    } catch {
      return NextResponse.json({ error: 'Source not found' }, { status: 404 });
    }

    const guard = await guardAI(userId, 'assistant');
    if (!guard.ok) return guard.response;

    const result = await callAI({
      systemPrompt: 'You are an expert educator. Explain the provided text in simple, clear terms. Break down complex concepts. Plain text, no LaTeX.',
      userPrompt: `Explain this text in simple terms:\n\n${text}`,
      tier: 'fast',
      maxTokens: 350,
      usage: { userId, route: 'assistant/editor-explain' },
    });

    return NextResponse.json({ explanation: result.content });
  } catch (error) {
    console.error('[ai/editor/explain] error', error);
    const { response, status } = formatAIErrorResponse(error, 'Failed to explain text');
    return NextResponse.json(response, { status });
  }
}
