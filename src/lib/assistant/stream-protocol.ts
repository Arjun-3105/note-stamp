/**
 * Wire protocol for POST /api/ai/assistant/chat.
 *
 * The response is NDJSON (`application/x-ndjson`): one JSON object per line.
 *
 *   {"type":"meta","sessionId":"…","citations":[{n,label,sourceId,…}]}   exactly once, first
 *   {"type":"token","text":"…"}                                           zero or more
 *   {"type":"done","messageId":"…"}                                       on success, last
 *   {"type":"error","message":"…","code":"…"}                             on failure, last
 *
 * This module is pure (no server imports) so the browser and tests can use it.
 */

export interface StreamCitation {
  n: number;
  label: string;
  sourceId: string;
  sourceTitle?: string;
  chunkIndex: number;
  pageStart?: number;
  pageEnd?: number;
  startSeconds?: number;
  sectionTitle?: string;
  snippet?: string;
}

export type ChatStreamEvent =
  | { type: 'meta'; sessionId: string; citations: StreamCitation[] }
  | { type: 'token'; text: string }
  | { type: 'done'; messageId?: string }
  | { type: 'error'; message: string; code?: string };

export const CHAT_STREAM_CONTENT_TYPE = 'application/x-ndjson; charset=utf-8';

export function encodeEvent(event: ChatStreamEvent): string {
  return `${JSON.stringify(event)}\n`;
}

function isEvent(value: unknown): value is ChatStreamEvent {
  if (!value || typeof value !== 'object') return false;
  const t = (value as { type?: unknown }).type;
  return t === 'meta' || t === 'token' || t === 'done' || t === 'error';
}

/**
 * Incremental NDJSON parser. Feed it decoded text in arbitrary pieces; it
 * returns the complete events found so far and keeps any partial line.
 */
export function createEventParser() {
  let buffer = '';
  const parseLine = (line: string): ChatStreamEvent | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    try {
      const value = JSON.parse(trimmed);
      return isEvent(value) ? value : null;
    } catch {
      return null;
    }
  };
  return {
    push(text: string): ChatStreamEvent[] {
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      return lines.map(parseLine).filter((e): e is ChatStreamEvent => e !== null);
    },
    /** Call once the stream has ended to flush a final line without a newline. */
    flush(): ChatStreamEvent[] {
      const rest = parseLine(buffer);
      buffer = '';
      return rest ? [rest] : [];
    },
  };
}

export interface ReadChatStreamHandlers {
  onMeta?: (event: Extract<ChatStreamEvent, { type: 'meta' }>) => void;
  onToken?: (text: string, full: string) => void;
}

export interface ChatStreamResult {
  content: string;
  sessionId?: string;
  messageId?: string;
  citations: StreamCitation[];
  error?: { message: string; code?: string };
}

/** Read a chat response body to the end, calling handlers as events arrive. */
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  handlers: ReadChatStreamHandlers = {}
): Promise<ChatStreamResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = createEventParser();
  const result: ChatStreamResult = { content: '', citations: [] };

  const handle = (event: ChatStreamEvent) => {
    switch (event.type) {
      case 'meta':
        result.sessionId = event.sessionId;
        result.citations = event.citations ?? [];
        handlers.onMeta?.(event);
        break;
      case 'token':
        result.content += event.text;
        handlers.onToken?.(event.text, result.content);
        break;
      case 'done':
        result.messageId = event.messageId;
        break;
      case 'error':
        result.error = { message: event.message, code: event.code };
        break;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true })).forEach(handle);
    }
    parser.push(decoder.decode()).forEach(handle);
    parser.flush().forEach(handle);
  } finally {
    reader.releaseLock();
  }
  return result;
}
