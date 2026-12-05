'use client';

/**
 * useAssistant — streaming tutor chat for one (context, mode).
 *
 * Talks to POST /api/ai/assistant/chat, which answers with an NDJSON event
 * stream (see src/lib/assistant/stream-protocol.ts). Keeps the server
 * sessionId across turns, attaches the numbered citations to each assistant
 * message, and can be stopped mid-answer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { readChatStream, type StreamCitation } from '@/lib/assistant/stream-protocol';
import type { CorrectionData } from '@/components/assistant/CorrectionDiff';

export type AssistantMode = 'teacher' | 'corrector' | 'quiz_hint' | 'roadmap_guide' | 'problem_solver';
export type ContextType = 'source' | 'workspace' | 'quiz' | 'roadmap' | 'problem';
export type TeachingStyle = 'direct' | 'socratic';

export interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  citations?: StreamCitation[];
  /** True while tokens are still arriving. */
  streaming?: boolean;
  /** Set when the learner pressed Stop. */
  stopped?: boolean;
  correction?: CorrectionData;
}

export interface FocusTopicInput {
  label: string;
  description?: string;
}

export interface UseAssistantOptions {
  contextType: ContextType;
  contextId?: string;
  mode: AssistantMode;
  style?: TeachingStyle;
}

export interface SendOptions {
  focusTopic?: FocusTopicInput | null;
}

export interface UseAssistantReturn {
  messages: ChatMessage[];
  /** A request is in flight (waiting or streaming). */
  isLoading: boolean;
  /** In flight and no answer text has arrived yet. */
  isWaiting: boolean;
  error: string | null;
  errorCode: string | null;
  sessionId: string | null;
  sendMessage: (text: string, options?: SendOptions) => Promise<void>;
  stop: () => void;
  clearMessages: () => void;
}

export function useAssistant({ contextType, contextId, mode, style }: UseAssistantOptions): UseAssistantReturn {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadingRef = useRef(false);
  const sessionRef = useRef<string | null>(null);

  // A different context or mode is a different conversation.
  useEffect(() => {
    abortRef.current?.abort();
    sessionRef.current = null;
    setSessionId(null);
    setMessages([]);
    setError(null);
    setErrorCode(null);
  }, [contextType, contextId, mode]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const updateLast = (patch: (m: ChatMessage) => ChatMessage) =>
    setMessages(prev => {
      const i = prev.length - 1;
      if (i < 0 || prev[i].role !== 'assistant') return prev;
      const next = prev.slice();
      next[i] = patch(prev[i]);
      return next;
    });

  const sendMessage = useCallback(
    async (text: string, options: SendOptions = {}) => {
      const message = text.trim();
      if (!message || !contextId || loadingRef.current) return;

      const controller = new AbortController();
      abortRef.current = controller;
      loadingRef.current = true;
      setIsLoading(true);
      setError(null);
      setErrorCode(null);
      setMessages(prev => [...prev, { role: 'user', content: message, timestamp: Date.now() }]);

      let started = false;
      const ensureAssistant = (citations?: StreamCitation[]) => {
        if (started) return;
        started = true;
        setMessages(prev => [
          ...prev,
          { role: 'assistant', content: '', timestamp: Date.now(), citations, streaming: true },
        ]);
      };

      try {
        const res = await fetch('/api/ai/assistant/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            message,
            contextType,
            contextId,
            mode,
            style,
            focusTopic: options.focusTopic
              ? { label: options.focusTopic.label.slice(0, 200), description: options.focusTopic.description?.slice(0, 480) }
              : null,
            sessionId: sessionRef.current ?? undefined,
          }),
        });

        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({}));
          setErrorCode(data.code ?? null);
          throw new Error(data.error || 'The tutor could not answer. Please try again.');
        }

        let citations: StreamCitation[] = [];
        const result = await readChatStream(res.body, {
          onMeta: meta => {
            citations = meta.citations ?? [];
            sessionRef.current = meta.sessionId;
            setSessionId(meta.sessionId);
          },
          onToken: (_chunk, full) => {
            ensureAssistant(citations);
            updateLast(m => ({ ...m, content: full }));
          },
        });

        if (started) {
          updateLast(m => ({ ...m, id: result.messageId, streaming: false }));
        }
        if (result.error) {
          setErrorCode(result.error.code ?? null);
          throw new Error(result.error.message);
        }
      } catch (err) {
        if (controller.signal.aborted) {
          if (started) updateLast(m => ({ ...m, streaming: false, stopped: true }));
        } else {
          if (started) updateLast(m => ({ ...m, streaming: false }));
          setError(err instanceof Error ? err.message : 'Something went wrong');
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        loadingRef.current = false;
        setIsLoading(false);
      }
    },
    [contextType, contextId, mode, style]
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const clearMessages = useCallback(() => {
    abortRef.current?.abort();
    sessionRef.current = null;
    setSessionId(null);
    setMessages([]);
    setError(null);
    setErrorCode(null);
  }, []);

  const last = messages[messages.length - 1];
  const isWaiting = isLoading && (!last || last.role === 'user');

  return { messages, isLoading, isWaiting, error, errorCode, sessionId, sendMessage, stop, clearMessages };
}
