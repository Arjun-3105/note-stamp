'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CircleCheck, FileText, Layers, Link as LinkIcon, Play, Plus, Sparkles, Type, X } from 'lucide-react';
import { AssistantPanel } from '@/components/assistant/AssistantPanel';
import type { ParsedCitation } from '@/lib/citations';
import { Workspace } from '@/lib/db/workspaces';
import { Source } from '@/lib/db/sources';

export default function WorkspaceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { userId } = useAuth();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const [chatOpen, setChatOpen] = useState(false);
  const [progressMap, setProgressMap] = useState<Record<string, { doneChunks:number; totalChunks:number; donePages:number; totalPages:number; doneTopics:number; totalTopics:number; pct:number }>>({});

  useEffect(() => {
    if (!userId) return;

    const fetchWorkspace = async () => {
      try {
        // Fetch workspace
        const wsRes = await fetch(`/api/workspaces/${id}`);
        if (!wsRes.ok) throw new Error('Failed to load workspace');
        const wsData = await wsRes.json();
        setWorkspace(wsData);

        // Fetch sources in workspace
        const srcRes = await fetch(`/api/workspaces/${id}/sources`);
        if (srcRes.ok) {
          const srcData = await srcRes.json();
          const srcs = srcData.sources || [];
          setSources(srcs);
          // fetch progress per source
          try {
            const pRes = await fetch(`/api/progress?workspaceId=${encodeURIComponent(id)}`);
            if (pRes.ok) {
              const pData = await pRes.json();
              const map: Record<string, any> = {};
              for (const p of (pData.progresses || [])) {
                const doneChunks = (p.completedChunks||[]).length;
                const totalChunks = p.totalChunks || doneChunks || 0;
                const donePages = (p.completedPages||[]).length;
                const totalPages = p.totalPages || donePages || 0;
                const doneTopics = (p.completedTopics||[]).length;
                const totalTopics = p.totalTopics || doneTopics || 0;
                const parts = [totalChunks? doneChunks/totalChunks : null, totalPages? donePages/totalPages : null, totalTopics? doneTopics/totalTopics : null].filter(v=>v!==null) as number[];
                const pct = parts.length ? Math.round((parts.reduce((a,b)=>a+b,0)/parts.length)*100) : 0;
                map[p.sourceId] = { doneChunks, totalChunks, donePages, totalPages, doneTopics, totalTopics, pct };
              }
              setProgressMap(map);
            }
          } catch {}
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unknown error');
      } finally {
        setLoading(false);
      }
    };

    fetchWorkspace();
  }, [userId, id]);

  if (loading) {
    return (
      <div className="page text-fg">
        <div className="skeleton h-3 w-32 mb-4" />
        <div className="skeleton h-6 w-64 mb-2" />
        <div className="skeleton h-4 w-80 mb-8" />
        <div className="rounded-lg border border-line bg-surface divide-y divide-line">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3.5">
              <div className="skeleton size-8" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-3.5 w-1/2" />
                <div className="skeleton h-3 w-1/4" />
              </div>
            </div>
          ))}
        </div>
        <p className="sr-only">Loading workspace...</p>
      </div>
    );
  }

  if (error || !workspace) {
    return (
      <div className="page">
        <div className="rounded-md bg-danger-soft border border-danger/25 px-4 py-3 text-sm text-danger mb-6">
          Error: {error || 'Workspace not found'}
        </div>
        <Link href="/workspace" className="btn btn-secondary">
          <ArrowLeft strokeWidth={1.75} />
          Back to Workspaces
        </Link>
      </div>
    );
  }

  const readyCount = sources.filter(s => s.status === 'ready').length;

  return (
    <div className="page text-fg">
      {chatOpen && (
        <WorkspaceChatDrawer workspaceId={id} title={workspace.title} onClose={() => setChatOpen(false)} onOpenCitation={(c) => {
          if (!c.sourceId) return;
          const q = new URLSearchParams();
          if (typeof c.timeSeconds === 'number') q.set('t', String(Math.floor(c.timeSeconds)));
          if (c.pageStart) q.set('page', String(c.pageStart));
          if (typeof c.chunkIndex === 'number') q.set('chunk', String(c.chunkIndex));
          router.push(`/learn/${id}/${c.sourceId}${q.toString() ? `?${q}` : ''}`);
        }} />
      )}
      {/* Header */}
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <Link href="/workspace" className="inline-flex items-center gap-1 text-xs text-fg-3 hover:text-fg-2 transition-colors mb-3">
            <ArrowLeft className="size-3.5" strokeWidth={1.75} />
            Back to Workspaces
          </Link>
          <h1 className="text-[22px] font-semibold tracking-tight text-fg">{workspace.title}</h1>
          {workspace.description && (
            <p className="mt-1 text-sm text-fg-2">{workspace.description}</p>
          )}
          <div className="mt-3 flex items-center gap-4 text-xs text-fg-3 flex-wrap tabular-nums">
            <span className="inline-flex items-center gap-1.5"><Layers className="size-3.5" strokeWidth={1.75} />{workspace.sourceCount} sources</span>
            <span className="inline-flex items-center gap-1.5"><CircleCheck className="size-3.5" strokeWidth={1.75} />{workspace.completedUnits}/{workspace.totalUnits} units completed</span>
            {Object.keys(progressMap).length > 0 && (() => {
              const vals = Object.values(progressMap);
              const avg = vals.length ? Math.round(vals.reduce((s,v)=>s+v.pct,0)/vals.length) : 0;
              const totalDone = vals.reduce((s,v)=>s+(v.doneChunks+v.donePages+v.doneTopics),0);
              const totalAll = vals.reduce((s,v)=>s+(v.totalChunks+v.totalPages+v.totalTopics),0);
              return <span className="chip chip-success tabular-nums">{avg}% tracked • {totalDone}/{totalAll} items</span>;
            })()}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setChatOpen(true)}
            disabled={readyCount === 0}
            title={readyCount === 0 ? 'Add a source first' : 'Ask questions answered from every source in this notebook'}
            className="btn btn-secondary"
          >
            <Sparkles strokeWidth={1.75} />
            Ask across all sources
          </button>
          <Link
            href={`/import?workspace=${id}`}
            className="btn btn-primary"
          >
            <Plus strokeWidth={1.75} />
            Add Source
          </Link>
        </div>
      </div>

      {/* Sources */}
      <h2 className="text-sm font-semibold text-fg mb-3">Sources</h2>
      {sources.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <FileText className="size-4" strokeWidth={1.75} />
          </div>
          <p className="text-sm font-medium text-fg">No sources added yet</p>
          <Link
            href={`/import?workspace=${id}`}
            className="btn btn-primary mt-3"
          >
            <Plus strokeWidth={1.75} />
            Add Your First Source
          </Link>
        </div>
      ) : (
        <div className="rounded-lg border border-line bg-surface divide-y divide-line overflow-hidden">
          {sources.map(source => {
            const prog = progressMap[source.$id];
            return (
            <Link
              key={source.$id}
              href={`/learn/${id}/${source.$id}`}
              className="flex items-start gap-3 px-4 py-3.5 hover:bg-hover transition-colors"
            >
              <div className="size-8 shrink-0 rounded-sm bg-raised border border-line text-fg-2 flex items-center justify-center">
                {source.sourceType === 'youtube' && <Play className="size-4" strokeWidth={1.75} />}
                {source.sourceType === 'pdf' && <FileText className="size-4" strokeWidth={1.75} />}
                {source.sourceType === 'url' && <LinkIcon className="size-4" strokeWidth={1.75} />}
                {source.sourceType === 'text' && <Type className="size-4" strokeWidth={1.75} />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-sm font-medium text-fg line-clamp-1">{source.title}</h3>
                  {prog && (prog.totalChunks>0 || prog.totalPages>0 || prog.totalTopics>0) && (
                    <span className="text-xs font-medium text-fg-2 tabular-nums shrink-0">{prog.pct}%</span>
                  )}
                </div>
                <p className="text-xs text-fg-3 mt-0.5">
                  <span className="capitalize">{source.sourceType}</span>
                  <span className="mx-1.5">·</span>
                  Status: <span className={
                    source.status === 'ready' ? 'text-success' :
                    source.status === 'processing' ? 'text-accent-fg' :
                    'text-danger'
                  }>{source.status}</span>
                </p>
                {prog && (prog.totalChunks>0 || prog.totalPages>0 || prog.totalTopics>0) ? (
                  <div className="mt-2.5 space-y-2">
                    <div className="progress-track max-w-md">
                      <div className="progress-fill green" style={{ width: `${prog.pct}%` }} />
                    </div>
                    <div className="flex gap-1.5 flex-wrap tabular-nums">
                      {prog.totalChunks>0 && <span className="chip">Chunks {prog.doneChunks}/{prog.totalChunks}</span>}
                      {prog.totalPages>0 && <span className="chip">Pages {prog.donePages}/{prog.totalPages}</span>}
                      {prog.totalTopics>0 && <span className="chip chip-success">Topics {prog.doneTopics}/{prog.totalTopics}</span>}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-fg-3 mt-1">No progress yet — open to track chunks/pages/topics</p>
                )}
              </div>
            </Link>
          )})}
        </div>
      )}
    </div>
  );
}

function WorkspaceChatDrawer({
  workspaceId,
  title,
  onClose,
  onOpenCitation,
}: {
  workspaceId: string;
  title: string;
  onClose: () => void;
  onOpenCitation: (c: ParsedCitation) => void;
}) {
  const handleKey = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
  }, [onClose]);
  useEffect(() => {
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [handleKey]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Notebook tutor">
      <button type="button" aria-label="Close" className="backdrop absolute inset-0" onClick={onClose} />
      <div className="relative h-full w-full max-w-[480px] flex flex-col border-l border-line-strong bg-surface shadow-overlay">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-line shrink-0">
          <div className="min-w-0">
            <p className="text-xs font-medium text-fg-3">Notebook tutor</p>
            <p className="text-sm font-semibold text-fg truncate">{title}</p>
          </div>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-icon btn-sm" aria-label="Close">
            <X strokeWidth={1.75} />
          </button>
        </div>
        <div className="flex-1 min-h-0">
          <AssistantPanel
            contextType="workspace"
            contextId={workspaceId}
            mode="teacher"
            modes={['teacher']}
            sourceTitle={title}
            onCitationClick={onOpenCitation}
          />
        </div>
      </div>
    </div>
  );
}
