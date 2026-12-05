/**
 * Chat sessions and messages.
 *
 * A session groups a learner's conversation for one (context, mode). Each
 * message is its own row in `chat_messages`, so concurrent writes can never
 * overwrite each other (the old design rewrote one JSON blob per message).
 * Sessions created before the migration still have their history in
 * `chat_sessions.messages`; it is read as a fallback but never written.
 */
import { supabaseServer, TABLES, mapDoc } from '@/lib/supabase-server';

export type ContextType = 'source' | 'workspace' | 'quiz' | 'roadmap' | 'problem';
export type AssistantMode = 'teacher' | 'corrector' | 'quiz_hint' | 'roadmap_guide' | 'problem_solver';
export type InputType = 'text' | 'voice';

export interface ChatCitation {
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

export interface ChatMessage {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  mode: AssistantMode;
  inputType: InputType;
  citations?: ChatCitation[];
}

export interface ChatSession {
  $id: string;
  userId: string;
  contextType: ContextType;
  contextId: string;
  /** Legacy JSON-encoded ChatMessage[]; new messages live in chat_messages. */
  messages: string;
  mode: AssistantMode;
  inputType: InputType;
  summary?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateChatSessionInput {
  userId: string;
  contextType: ContextType;
  contextId: string;
  mode: AssistantMode;
}

export async function createChatSession(data: CreateChatSessionInput): Promise<ChatSession> {
  const now = new Date().toISOString();
  const { data: doc, error } = await supabaseServer
    .from(TABLES.CHAT_SESSIONS)
    .insert({
      userId: data.userId,
      contextType: data.contextType,
      contextId: data.contextId,
      messages: '[]',
      mode: data.mode,
      inputType: 'text',
      summary: null,
      createdAt: now,
      updatedAt: now,
    })
    .select()
    .single();

  if (error) throw new Error(`Failed to create chat session: ${error.message}`);
  return mapDoc<ChatSession>(doc);
}

export async function getChatSession(sessionId: string): Promise<ChatSession | null> {
  const { data, error } = await supabaseServer.from(TABLES.CHAT_SESSIONS).select('*').eq('id', sessionId).maybeSingle();
  if (error || !data) return null;
  return mapDoc<ChatSession>(data);
}

async function findSession(
  userId: string,
  contextType: ContextType,
  contextId: string,
  mode: AssistantMode
): Promise<ChatSession | null> {
  const { data, error } = await supabaseServer
    .from(TABLES.CHAT_SESSIONS)
    .select('*')
    .eq('userId', userId)
    .eq('contextType', contextType)
    .eq('contextId', contextId)
    .eq('mode', mode)
    // Oldest first, so two racing creators converge on the same session.
    .order('createdAt', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return mapDoc<ChatSession>(data);
}

/**
 * Return the caller's session for this context and mode, creating it if
 * needed. If a sessionId is supplied it must belong to the same user and
 * context, otherwise it is ignored.
 */
export async function findOrCreateChatSession(
  userId: string,
  contextType: ContextType,
  contextId: string,
  mode: AssistantMode,
  sessionId?: string
): Promise<ChatSession> {
  if (sessionId) {
    const s = await getChatSession(sessionId);
    if (s && s.userId === userId && s.contextType === contextType && s.contextId === contextId) return s;
  }
  const existing = await findSession(userId, contextType, contextId, mode);
  if (existing) return existing;
  await createChatSession({ userId, contextType, contextId, mode });
  // Re-read so concurrent first requests resolve to the oldest row.
  return (await findSession(userId, contextType, contextId, mode))!;
}

export function parseMessages(session: ChatSession): ChatMessage[] {
  try {
    const parsed = JSON.parse(session.messages || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Append one message. Returns the new message id.
 * The signature stays compatible with older callers that pass no options.
 */
export async function addMessage(
  sessionId: string,
  role: 'user' | 'assistant',
  content: string,
  mode: AssistantMode,
  _inputType: InputType = 'text',
  options: { userId?: string; citations?: ChatCitation[] } = {}
): Promise<string> {
  let userId = options.userId;
  if (!userId) {
    const session = await getChatSession(sessionId);
    if (!session) throw new Error('Chat session not found');
    userId = session.userId;
  }

  const now = new Date().toISOString();
  const { data, error } = await supabaseServer
    .from(TABLES.CHAT_MESSAGES)
    .insert({
      sessionId,
      userId,
      role,
      content,
      mode,
      citations: options.citations?.length ? options.citations : null,
      createdAt: now,
    })
    .select('id')
    .single();
  if (error) throw new Error(`Failed to save chat message: ${error.message}`);

  await supabaseServer.from(TABLES.CHAT_SESSIONS).update({ updatedAt: now }).eq('id', sessionId);
  return data.id as string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToMessage(row: any): ChatMessage {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    timestamp: row.createdAt,
    mode: row.mode,
    inputType: 'text',
    citations: Array.isArray(row.citations) ? row.citations : undefined,
  };
}

/** Most recent `limit` messages, oldest first. Falls back to legacy JSON history. */
export async function listRecentMessages(session: ChatSession, limit = 20): Promise<ChatMessage[]> {
  const { data, error } = await supabaseServer
    .from(TABLES.CHAT_MESSAGES)
    .select('id, role, content, mode, citations, createdAt')
    .eq('sessionId', session.$id)
    .order('createdAt', { ascending: false })
    .limit(limit);
  const rows = !error && data ? data.map(rowToMessage).reverse() : [];
  if (rows.length >= limit) return rows;
  const legacy = parseMessages(session);
  return [...legacy, ...rows].slice(-limit);
}

export async function countMessages(sessionId: string): Promise<number> {
  const { count } = await supabaseServer
    .from(TABLES.CHAT_MESSAGES)
    .select('id', { count: 'exact', head: true })
    .eq('sessionId', sessionId);
  return count ?? 0;
}

/** Messages older than the most recent `skipRecent`, oldest first (for summarising). */
export async function listOlderMessages(sessionId: string, skipRecent: number, limit = 40): Promise<ChatMessage[]> {
  const { data, error } = await supabaseServer
    .from(TABLES.CHAT_MESSAGES)
    .select('id, role, content, mode, citations, createdAt')
    .eq('sessionId', sessionId)
    .order('createdAt', { ascending: false })
    .range(skipRecent, skipRecent + limit - 1);
  if (error || !data) return [];
  return data.map(rowToMessage).reverse();
}

export async function updateChatSessionSummary(sessionId: string, summary: string): Promise<void> {
  await supabaseServer
    .from(TABLES.CHAT_SESSIONS)
    .update({ summary, updatedAt: new Date().toISOString() })
    .eq('id', sessionId);
}

export async function updateChatSessionMode(sessionId: string, mode: AssistantMode): Promise<void> {
  const { error } = await supabaseServer
    .from(TABLES.CHAT_SESSIONS)
    .update({ mode, updatedAt: new Date().toISOString() })
    .eq('id', sessionId);
  if (error) throw new Error(`Failed to update chat session mode: ${error.message}`);
}

export async function clearChatSessionMessages(sessionId: string): Promise<void> {
  await supabaseServer.from(TABLES.CHAT_MESSAGES).delete().eq('sessionId', sessionId);
  await supabaseServer
    .from(TABLES.CHAT_SESSIONS)
    .update({ messages: '[]', summary: null, updatedAt: new Date().toISOString() })
    .eq('id', sessionId);
}
