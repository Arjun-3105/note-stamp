/**
 * Pure conversation helpers (no I/O): shaping stored turns for the model and
 * deciding when a follow-up needs rewriting before retrieval.
 */
import type { AIMessage } from '@/lib/ai';
import type { ChatMessage } from '@/lib/db/chat-sessions';

export const HISTORY_TURNS = 10;
const MAX_TURN_CHARS = 2000;

/** Recent stored messages → model messages, capped per turn. */
export function toModelMessages(history: ChatMessage[]): AIMessage[] {
  return history
    .filter(m => m.content?.trim())
    .map(m => ({
      role: m.role,
      content: m.content.length > MAX_TURN_CHARS ? `${m.content.slice(0, MAX_TURN_CHARS)}…` : m.content,
    }));
}

const REFERRING = /\b(it|this|that|these|those|they|them|he|she|above|previous|earlier|again|more|else|same|how so|example|another|continue|next|go on)\b/i;
const LEADING_FOLLOW_UP = /^(and|but|so|also|then|what about|how about|why|it|its|this|that|these|those|they|same|ok|okay)\b/i;

/** Whether a follow-up depends on the conversation to be understood. */
export function needsRewrite(message: string, history: ChatMessage[]): boolean {
  if (history.length === 0) return false;
  const text = message.trim();
  const words = text.split(/\s+/).length;
  if (words < 6) return true;
  if (LEADING_FOLLOW_UP.test(text)) return words <= 40;
  return words <= 12 && REFERRING.test(text);
}
