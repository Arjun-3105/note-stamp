/**
 * Compatibility shim. Source text and roadmaps used to live on the local
 * filesystem, which does not persist on serverless hosts. They now live in
 * Postgres (see src/lib/storage/source-store.ts). Prefer the store directly in
 * new code.
 */
import { getSourceDocument, getArtifact, saveArtifact } from '@/lib/storage/source-store';

export async function getLocalTranscript(sourceId: string): Promise<string | null> {
  return getSourceDocument(sourceId);
}

/** Legacy callers pass `${sourceId}_prereqs` to mean the prerequisite map. */
function artifactTarget(sourceIdOrKey: string): { sourceId: string; kind: string } {
  if (sourceIdOrKey.endsWith('_prereqs')) {
    return { sourceId: sourceIdOrKey.slice(0, -'_prereqs'.length), kind: 'prereqs' };
  }
  return { sourceId: sourceIdOrKey, kind: 'roadmap' };
}

export async function getLocalRoadmap(sourceIdOrKey: string, isDetailed = false): Promise<any | null> {
  const { sourceId, kind } = artifactTarget(sourceIdOrKey);
  return getArtifact(sourceId, kind, isDetailed ? 'detailed' : 'default');
}

export async function saveLocalRoadmap(sourceIdOrKey: string, roadmap: unknown, isDetailed = false): Promise<void> {
  const { sourceId, kind } = artifactTarget(sourceIdOrKey);
  await saveArtifact(sourceId, kind, roadmap, { key: isDetailed ? 'detailed' : 'default' });
}
