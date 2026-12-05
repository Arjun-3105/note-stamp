import { getSource } from '@/lib/db/sources';
import { getWorkspace } from '@/lib/db/workspaces';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * Verify the user has access to a source (via ownership or workspace membership).
 * Returns the source if access granted, throws if not.
 */
export async function verifySourceAccess(sourceId: string, userId: string) {
  if (!isUuid(sourceId)) throw new Error('Source not found');
  const source = await getSource(sourceId);
  if (!source) {
    throw new Error('Source not found');
  }

  if (source.userId === userId) {
    return source;
  }

  const workspace = await getWorkspace(source.workspaceId);
  if (!workspace || workspace.userId !== userId) {
    throw new Error('Source not found');
  }

  return source;
}

/**
 * Verify the user has access to a workspace.
 */
export async function verifyWorkspaceAccess(workspaceId: string, userId: string) {
  if (!isUuid(workspaceId)) throw new Error('Workspace not found');
  const workspace = await getWorkspace(workspaceId);
  if (!workspace || workspace.userId !== userId) {
    throw new Error('Workspace not found');
  }
  return workspace;
}

export type AccessContextType = 'source' | 'workspace' | 'quiz' | 'roadmap' | 'problem';

/**
 * Verify the user may use a context in the assistant. Deny by default:
 * - source    → source ownership or workspace membership
 * - workspace → workspace ownership
 * - roadmap   → workspace ownership (contextId is a workspace id)
 * - quiz      → the quiz attempt must belong to the user
 * - problem   → not implemented, always denied
 */
export async function verifyContextAccess(contextType: AccessContextType, contextId: string, userId: string) {
  switch (contextType) {
    case 'source':
      return verifySourceAccess(contextId, userId);
    case 'workspace':
    case 'roadmap':
      return verifyWorkspaceAccess(contextId, userId);
    case 'quiz': {
      if (!isUuid(contextId)) throw new Error('Quiz attempt not found');
      const { getQuizAttempt } = await import('@/lib/db/quizzes');
      const attempt = await getQuizAttempt(contextId);
      if (!attempt || attempt.userId !== userId) throw new Error('Quiz attempt not found');
      return attempt;
    }
    default:
      throw new Error('This assistant context is not available');
  }
}

/**
 * Rate limit wrapper that returns a standardized response if limited.
 */
export { checkAssistantRateLimit, checkAIRateLimit, type RateLimitResult } from '@/lib/ratelimit';
