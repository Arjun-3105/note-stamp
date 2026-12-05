/**
 * Conversation memory helpers: turning stored messages into model turns,
 * rewriting follow-ups into standalone search queries, and keeping a rolling
 * summary of older turns.
 */
import { callAI } from '@/lib/ai';
import { HISTORY_TURNS, needsRewrite, toModelMessages } from './conversation';
import {
  countMessages,
  listOlderMessages,
  updateChatSessionSummary,
  type ChatMessage,
  type ChatSession,
} from '@/lib/db/chat-sessions';

export { HISTORY_TURNS, toModelMessages, needsRewrite };

const SUMMARY_EVERY = 12;

/**
 * Turn a follow-up ("why does it do that?") into a standalone search query
 * using the recent turns. Falls back to simple concatenation on any failure.
 */
export async function condenseQuery(
  message: string,
  history: ChatMessage[],
  opts: { userId: string; focus?: string; signal?: AbortSignal }
): Promise<string> {
  const focus = opts.focus ? ` ${opts.focus}` : '';
  if (!needsRewrite(message, history)) return `${message}${focus}`;

  const lastUser = [...history].reverse().find(m => m.role === 'user')?.content ?? '';
  const fallback = `${lastUser.slice(0, 300)} ${message}${focus}`;
  try {
    const recent = history
      .slice(-4)
      .map(m => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${m.content.slice(0, 600)}`)
      .join('\n');
    const result = await callAI({
      tier: 'budget',
      maxTokens: 60,
      temperature: 0,
      timeoutMs: 6000,
      signal: opts.signal,
      systemPrompt:
        'Rewrite the learner\'s last message as one standalone search query for their study material. Resolve pronouns using the conversation. Output only the query, no quotes.',
      userPrompt: `Conversation:\n${recent}\n\nLast message: ${message}${focus ? `\nTopic in focus:${focus}` : ''}`,
      usage: { userId: opts.userId, route: 'internal/query-rewrite' },
    });
    const query = result.content.trim().replace(/^["']|["']$/g, '').split('\n')[0];
    return query.length > 3 && query.length < 400 ? query : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Refresh the rolling summary of turns that no longer fit in the window.
 * Runs every SUMMARY_EVERY messages; intended for `after()`.
 */
export async function maybeRefreshSummary(session: ChatSession, userId: string): Promise<void> {
  const total = await countMessages(session.$id);
  if (total <= HISTORY_TURNS || total % SUMMARY_EVERY > 1) return;

  const older = await listOlderMessages(session.$id, HISTORY_TURNS, 40);
  if (older.length === 0) return;
  const transcript = older.map(m => `${m.role === 'user' ? 'Learner' : 'Tutor'}: ${m.content.slice(0, 800)}`).join('\n');

  const result = await callAI({
    tier: 'budget',
    maxTokens: 300,
    temperature: 0.2,
    systemPrompt:
      'Summarise this tutoring conversation for the tutor\'s memory in at most 120 words: topics covered, what the learner understood, their misconceptions and open questions. Plain text.',
    userPrompt: `${session.summary ? `Previous summary: ${session.summary}\n\n` : ''}Conversation:\n${transcript}`,
    usage: { userId, route: 'internal/chat-summary' },
  });
  const summary = result.content.trim();
  if (summary) await updateChatSessionSummary(session.$id, summary.slice(0, 1500));
}
