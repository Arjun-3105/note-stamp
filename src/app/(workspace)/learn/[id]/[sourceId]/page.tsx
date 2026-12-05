'use client';

import { use, useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Panel, Group as PanelGroup, Separator as PanelResizeHandle } from "react-resizable-panels";
import { Source } from '@/lib/db/sources';
import { Workspace } from '@/lib/db/workspaces';
import { SourceViewer } from '@/components/learn/SourceViewer';
import { AssistantPanel, MODE_META, MODE_ICONS } from '@/components/assistant/AssistantPanel';
import type { AssistantMode, FocusTopic, RoadmapNodeInfo, PendingPrompt } from '@/components/assistant/AssistantPanel';
import { StudyGuidePanel, type StudyGuideJump } from '@/components/assistant/StudyGuidePanel';
import { TopicRoadmap } from '@/components/learn/TopicRoadmap';
import type { RoadmapNode, RoadmapEdge } from '@/components/learn/TopicRoadmap';
import { LearningMapView } from '@/components/learn/LearningMapView';
import { ParsedCitation } from '@/lib/citations';
import { FlashcardsView } from '@/components/learn/FlashcardsView';
import { QuizView } from '@/components/learn/QuizView';
import { PracticeView } from '@/components/learn/PracticeView';
import { ApiKeyModal } from '@/components/keys/ApiKeyModal';
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, KeyRound,
  PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Sigma, Sparkles, Star, TerminalSquare,
  ArrowRightToLine, Cpu, CircleCheck,
} from 'lucide-react';

const BlockNoteEditor = dynamic(
  () => import('@/components/editor/BlockNoteEditor').then(m => m.BlockNoteEditor),
  { ssr: false, loading: () => null }
);

const CodeSandbox = dynamic(
  () => import('@/components/sandbox/CodeSandbox').then(m => m.CodeSandbox),
  { ssr: false, loading: () => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: '100%', color: 'var(--color-fg-3)', fontSize: 13 }}>
      <span className="spinner" />Loading Python sandbox…
    </div>
  )}
);

const MathWhiteboard = dynamic(
  () => import('@/components/math/MathWhiteboard').then(m => m.MathWhiteboard),
  { ssr: false, loading: () => (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: '100%', color: 'var(--color-fg-3)', fontSize: 13 }}>
      <span className="spinner" />Loading math whiteboard…
    </div>
  )}
);

const SOURCE_META: Record<string, { icon: string; label: string; color: string }> = {
  youtube: { icon: '▶', label: 'YouTube',  color: 'var(--color-fg)' },
  pdf:     { icon: '⬜', label: 'PDF',      color: 'var(--color-fg)' },
  url:     { icon: '⬡', label: 'Article',  color: 'var(--color-fg)' },
  text:    { icon: '✎', label: 'Text',     color: 'var(--color-fg)' },
  github:  { icon: '⊞', label: 'GitHub',   color: 'var(--color-fg)' },
};

const TABS = ['Learn', 'Guide', 'Notes', 'Flashcards', 'Quiz', 'Practice', 'Sandbox', 'Math'];

export default function SourceDetailPage({
  params,
}: {
  params: Promise<{ id: string; sourceId: string }>;
}) {
  const { id, sourceId } = use(params);
  const { userId } = useAuth();

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [noteContent, setNoteContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | null>(null);
  const [activeTab, setActiveTab] = useState('Learn');

  // AI panel
  const [aiOpen, setAiOpen] = useState(true);
  const [sourceOpen, setSourceOpen] = useState(true);
  const [aiMode, setAiMode] = useState<AssistantMode>('teacher');
  const [selectedTopic, setSelectedTopic] = useState<FocusTopic | null>(null);
  const [showModeMenu, setShowModeMenu] = useState(false);
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const aiPanelRef = useRef<any>(null);
  const sourcePanelRef = useRef<any>(null);
  const sourceViewerRef = useRef<any>(null);

  const [pendingPrompt, setPendingPrompt] = useState<PendingPrompt | null>(null);

  /** Move the source viewer to a passage: video time first, then page, then chunk. */
  const jumpTo = useCallback((target: { timeSeconds?: number; page?: number; chunkIndex?: number }) => {
    const apply = (attempt = 0) => {
      const viewer = sourceViewerRef.current;
      if (!viewer) {
        if (attempt < 20) setTimeout(() => apply(attempt + 1), 100);
        return;
      }
      if (typeof target.timeSeconds === 'number') viewer.seekTo(target.timeSeconds);
      else if (target.page) viewer.goToPage(target.page);
      if (typeof target.chunkIndex === 'number' && !target.page) viewer.goToChunk(target.chunkIndex);
    };
    setSourceOpen(true);
    apply();
  }, []);

  const handleCitationClick = useCallback((citation: ParsedCitation) => {
    if (citation.sourceId && citation.sourceId !== sourceId) return;
    jumpTo({ timeSeconds: citation.timeSeconds, page: citation.pageStart, chunkIndex: citation.chunkIndex });
  }, [jumpTo, sourceId]);

  const askTutor = useCallback((text: string) => {
    setAiMode('teacher');
    setAiOpen(true);
    setPendingPrompt({ text, nonce: Date.now() });
  }, []);

  // Roadmap
  const [roadmapNodes, setRoadmapNodes] = useState<RoadmapNode[]>([]);
  const [roadmapEdges, setRoadmapEdges] = useState<RoadmapEdge[]>([]);
  const [roadmapLoading, setRoadmapLoading] = useState(false);
  const [roadmapOpen, setRoadmapOpen] = useState(false);
  const [isDetailedRoadmap, setIsDetailedRoadmap] = useState(false);
  const [roadmapError, setRoadmapError] = useState<{ message: string; isCreditsExhausted: boolean } | null>(null);
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);

  // Deep links from workspace chat citations: /learn/{ws}/{source}?t=…&page=…&chunk=…
  const deepLinkApplied = useRef(false);
  useEffect(() => {
    if (!source || deepLinkApplied.current) return;
    deepLinkApplied.current = true;
    const q = new URLSearchParams(window.location.search);
    const num = (key: string) => {
      const v = q.get(key);
      const n = v === null ? NaN : Number(v);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const target = { timeSeconds: num('t'), page: num('page') || undefined, chunkIndex: num('chunk') };
    if (target.timeSeconds !== undefined || target.page !== undefined || target.chunkIndex !== undefined) {
      jumpTo(target);
    }
  }, [source, jumpTo]);

  // Close mode menu on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (modeMenuRef.current && !modeMenuRef.current.contains(e.target as Node)) {
        setShowModeMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Load source + workspace + notes
  useEffect(() => {
    if (!userId) return;
    (async () => {
      try {
        const [wsRes, srcRes, noteRes] = await Promise.all([
          fetch(`/api/workspaces/${id}`),
          fetch(`/api/sources/${sourceId}`),
          fetch(`/api/notes?sourceId=${sourceId}`),
        ]);
        if (!wsRes.ok || !srcRes.ok) throw new Error('Failed to load');
        setWorkspace(await wsRes.json());
        const src = await srcRes.json();
        setSource(src);
        if (noteRes.ok) {
          const d = await noteRes.json();
          setNoteContent(d.note?.content || '');
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unknown error');
      } finally {
        setLoading(false);
      }
    })();
  }, [userId, id, sourceId]);

  const generateRoadmap = useCallback((forceDetailed = false) => {
    if (!source) return;
    let meta: any = {};
    try { meta = JSON.parse(source.metadata as unknown as string || '{}'); } catch {}

    if (!forceDetailed && meta.roadmap) {
      setRoadmapNodes(meta.roadmap.nodes || []);
      setRoadmapEdges(meta.roadmap.edges || []);
      setRoadmapOpen(true);
      if (meta.roadmap.isDetailed) {
        setIsDetailedRoadmap(true);
      }
      return;
    }

    // Trigger roadmap generation using sourceId instead of full transcript
    setRoadmapLoading(true);
    setRoadmapError(null);
    fetch('/api/concept-map', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceId, ...(forceDetailed ? { detailed: true } : {}) }),
    })
      .then(async r => {
        const data = await r.json();
        if (!r.ok || data.error) {
          const isCredits = Boolean(
            r.status === 402 ||
            data.code === 'AI_CREDITS_EXHAUSTED' ||
            data.isCreditsExhausted ||
            data.error?.toLowerCase().includes('credits') ||
            data.error?.toLowerCase().includes('quota')
          );
          setRoadmapError({
            message: data.error || 'Failed to generate concept map',
            isCreditsExhausted: isCredits,
          });
          return;
        }
        if (data.nodes?.length) {
          setRoadmapNodes(data.nodes);
          setRoadmapEdges(data.edges || []);
          setRoadmapOpen(true);
          if (forceDetailed) setIsDetailedRoadmap(true);
          setRoadmapError(null);
        }
      })
      .catch((err) => {
        setRoadmapError({
          message: err instanceof Error ? err.message : 'Network error loading concept map',
          isCreditsExhausted: false,
        });
      })
      .finally(() => setRoadmapLoading(false));
  }, [source, sourceId]);

  const generateDetailedRoadmap = useCallback(() => {
    generateRoadmap(true);
  }, [generateRoadmap]);

  // Auto-generate roadmap from transcript
  useEffect(() => {
    generateRoadmap(false);
  }, [generateRoadmap]);

  const handleSaveNotes = useCallback(async (content: string) => {
    setSaveStatus('saving');
    try {
      await fetch('/api/notes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceId, content }),
      });
      setNoteContent(content);
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus(null), 2000);
    } catch { setSaveStatus(null); }
  }, [sourceId]);

  const handleSelectTopic = useCallback((node: RoadmapNode) => {
    if (!node.id) { setSelectedTopic(null); return; }
    setSelectedTopic({ id: node.id, label: node.label, description: node.description });
    setAiMode('teacher');
    setAiOpen(true);
  }, []);

  if (loading) return (
    <div className="flex h-screen items-center justify-center bg-canvas">
      <div className="flex items-center gap-3 text-fg-2 text-sm font-medium">
        <span className="spinner" />
        Loading workspace…
      </div>
    </div>
  );

  if (error || !workspace || !source) return (
    <div className="flex flex-col h-screen items-center justify-center bg-canvas gap-3">
      <p className="text-danger text-sm font-medium">{error || 'Source not found'}</p>
      <Link href={`/workspace/${id}`} className="btn btn-secondary btn-sm"><ArrowLeft strokeWidth={1.75} />Back to workspace</Link>
    </div>
  );

  const meta = SOURCE_META[source.sourceType] || SOURCE_META.text;
  const title = source.title;
  let parsedMeta: any = {};
  try { parsedMeta = JSON.parse(source.metadata as unknown as string || '{}'); } catch {}

  const currentModeMeta = MODE_META[aiMode];

  // Cast roadmapNodes for the assistant panel
  const assistantRoadmapNodes: RoadmapNodeInfo[] = roadmapNodes.map(n => ({
    id: n.id,
    label: n.label,
    description: n.description,
    difficulty: n.difficulty,
  }));

  return (
    <div className="flex flex-col h-screen overflow-hidden bg-canvas text-fg">
      {/* ── Header ── */}
      <header className="h-12 shrink-0 border-b border-line flex items-center justify-between gap-3 px-3 bg-canvas relative z-20">
        <div className="flex items-center gap-1 min-w-0">
          <Link
            href={`/workspace/${id}`}
            className="btn btn-ghost btn-icon btn-sm"
            aria-label="Back to workspace"
            title="Back to workspace"
          >
            <ArrowLeft strokeWidth={1.75} />
          </Link>
          <button
            onClick={() => setSourceOpen(prev => !prev)}
            className="btn btn-ghost btn-icon btn-sm"
            title={sourceOpen ? 'Hide source panel' : 'Show source panel'}
            aria-label={sourceOpen ? 'Hide source panel' : 'Show source panel'}
          >
            {sourceOpen ? <PanelLeftClose strokeWidth={1.75} /> : <PanelLeftOpen strokeWidth={1.75} />}
          </button>
          <div className="flex items-center gap-1.5 text-[13px] text-fg-3 min-w-0 ml-1">
            <Link href={`/workspace/${id}`} className="hover:text-fg transition-colors truncate max-w-[200px]">{workspace.title}</Link>
            <ChevronRight className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="text-fg font-medium truncate">{title}</span>
          </div>
        </div>

        {/* Center: mode badge (clickable → mode menu) */}
        <div className="flex items-center gap-3" ref={modeMenuRef}>
          <div className="relative">
            <button
              onClick={() => setShowModeMenu(o => !o)}
              className="btn btn-secondary btn-sm"
              aria-haspopup="menu"
              aria-expanded={showModeMenu}
            >
              {(() => { const CurrentModeIcon = MODE_ICONS[aiMode]; return <CurrentModeIcon className="text-fg-2" strokeWidth={1.75} />; })()}
              {currentModeMeta.label}
              <ChevronDown className="!size-3 text-fg-3" strokeWidth={1.75} />
            </button>

            {/* Mode dropdown */}
            {showModeMenu && (
              <div
                className="overlay absolute top-full mt-1.5 left-1/2 -translate-x-1/2 w-56 !rounded-md overflow-hidden p-1 z-50"
                role="menu"
              >
                {(Object.entries(MODE_META) as [AssistantMode, typeof currentModeMeta][])
                  .filter(([k]) => k !== 'quiz_hint')
                  .map(([key, m]) => {
                    const ModeIcon = MODE_ICONS[key];
                    return (
                    <button
                      key={key}
                      onClick={() => { setAiMode(key); setAiOpen(true); setShowModeMenu(false); }}
                      role="menuitem"
                      className={`w-full text-left h-8 px-2 rounded-sm flex items-center gap-2.5 transition-colors hover:bg-hover ${aiMode === key ? 'bg-raised' : ''}`}
                    >
                      <ModeIcon className="size-4 shrink-0 text-fg-2" strokeWidth={1.75} />
                      <span className={`text-[13px] font-medium ${aiMode === key ? 'text-fg' : 'text-fg-2'}`}>
                        {m.label}
                      </span>
                      {aiMode === key && (
                        <Check className="ml-auto size-3.5 text-accent-fg" strokeWidth={2} />
                      )}
                    </button>
                    );
                  })}
              </div>
            )}
          </div>
        </div>

        {/* Right: save status & toggle AI */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-fg-3">
            {saveStatus === 'saving' && <span>Saving…</span>}
            {saveStatus === 'saved' && <span className="inline-flex items-center gap-1 text-success font-medium"><Check className="size-3" strokeWidth={2} />Saved</span>}
          </div>
          <button
            onClick={() => {
              if (aiOpen) {
                aiPanelRef.current?.collapse();
              } else {
                setAiOpen(true);
                setTimeout(() => aiPanelRef.current?.expand(), 0);
              }
            }}
            className="btn btn-ghost btn-icon btn-sm"
            title={aiOpen ? 'Hide AI panel' : 'Show AI panel'}
            aria-label={aiOpen ? 'Hide AI panel' : 'Show AI panel'}
          >
            {aiOpen ? <PanelRightClose strokeWidth={1.75} /> : <PanelRightOpen strokeWidth={1.75} />}
          </button>
        </div>
      </header>

      {/* ── Body: roadmap mode gets its own 2-column layout ── */}
      {aiMode === 'roadmap_guide' ? (
        <PanelGroup orientation="horizontal" className="flex flex-1 overflow-hidden bg-canvas">
          {/* Left: source */}
          {sourceOpen && (
            <>
              <Panel defaultSize={38} minSize={20} className="flex flex-col bg-canvas">
                <SourceViewer ref={sourceViewerRef} sourceId={source.$id} sourceType={source.sourceType} url={source.url} title={source.title} />
              </Panel>
              <PanelResizeHandle className="w-px bg-line hover:bg-accent transition-colors cursor-col-resize" />
            </>
          )}
          {/* Right: full learning map */}
          <Panel className="flex flex-col bg-canvas">
            <LearningMapView
              nodes={roadmapNodes}
              edges={roadmapEdges}
              sourceId={source.$id}
              sourceTitle={title}
              loading={roadmapLoading}
              isDetailed={isDetailedRoadmap}
              onGenerateDetailed={generateDetailedRoadmap}
            />
          </Panel>
        </PanelGroup>
      ) : (

      /* ── 3-column body (all other modes) ── */
      <PanelGroup orientation="horizontal" className="flex flex-1 overflow-hidden bg-canvas">

        {/* Column 1: Source Viewer */}
        {sourceOpen && (
          <>
            <Panel panelRef={sourcePanelRef} collapsible defaultSize={38} minSize={20} className="flex flex-col bg-canvas">
              <SourceViewer ref={sourceViewerRef} sourceId={source.$id} sourceType={source.sourceType} url={source.url} title={source.title} />
            </Panel>
            <PanelResizeHandle className="w-px bg-line hover:bg-accent transition-colors cursor-col-resize" />
          </>
        )}

        {/* Column 2: Center workspace */}
        <Panel className="flex flex-col relative bg-canvas">

          {/* Title + tabs */}
          <div className="px-6 pt-5 pb-0 shrink-0">
            <h1 className="text-xl font-semibold tracking-tight mb-3 leading-snug text-fg truncate">{title}</h1>
            <div className="flex items-center gap-1 border-b border-line overflow-x-auto" role="tablist" style={{ scrollbarWidth: 'none' }}>
              {TABS.map(tab => {
                const icon = tab === 'Sandbox'
                  ? <TerminalSquare className="size-3.5" strokeWidth={1.75} />
                  : tab === 'Math'
                    ? <Sigma className="size-3.5" strokeWidth={1.75} />
                    : null;
                return (
                <button
                  key={tab}
                  role="tab"
                  aria-selected={activeTab === tab}
                  onClick={() => setActiveTab(tab)}
                  className={`h-9 px-2.5 inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap transition-colors relative ${activeTab === tab ? 'text-fg' : 'text-fg-3 hover:text-fg-2'}`}
                >
                  {icon}
                  {tab}
                  {activeTab === tab && (
                    <span className="absolute -bottom-px left-1.5 right-1.5 h-px bg-fg" />
                  )}
                </button>
              )})}
            </div>
          </div>

          {/* Tab content */}
          <div className="flex-1 overflow-y-auto px-6 py-5">

            {/* ── LEARN TAB ── */}
            {activeTab === 'Learn' && (
              <div className="space-y-5 max-w-3xl">

                {/* Roadmap / concept map error banner */}
                {roadmapError && (
                  <div className="bg-surface rounded-lg p-4 border border-warn/30 space-y-3">
                    <div className="flex items-start gap-3">
                      <AlertTriangle className="size-4 text-warn shrink-0 mt-0.5" strokeWidth={1.75} />
                      <div className="flex-1">
                        <h3 className="text-sm font-semibold text-fg">
                          {roadmapError.isCreditsExhausted ? 'AI ran out of credits / quota limit' : 'Concept map generation failed'}
                        </h3>
                        <p className="text-[13px] text-fg-2 mt-1 leading-relaxed">
                          {roadmapError.message}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 pl-7">
                      {roadmapError.isCreditsExhausted && (
                        <button
                          onClick={() => setShowApiKeyModal(true)}
                          className="btn btn-primary btn-sm"
                        >
                          <KeyRound strokeWidth={1.75} />
                          <span>Add your own API key</span>
                        </button>
                      )}
                      <button
                        onClick={() => generateRoadmap(false)}
                        className="btn btn-secondary btn-sm"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                )}

                {/* Roadmap / concept map */}
                {(roadmapLoading || roadmapNodes.length > 0) && (
                  <div className="bg-surface rounded-lg border border-line overflow-hidden">
                    {roadmapLoading ? (
                      <div className="flex items-center gap-2 px-5 py-4 text-xs text-fg-3">
                        <span className="spinner" />
                        Mapping concepts from {source.sourceType}…
                      </div>
                    ) : (
                      <TopicRoadmap
                        nodes={roadmapNodes}
                        edges={roadmapEdges}
                        selectedNodeId={selectedTopic?.id || null}
                        onSelectNode={handleSelectTopic}
                        isOpen={roadmapOpen}
                        onToggle={() => setRoadmapOpen(o => !o)}
                      />
                    )}
                  </div>
                )}

                {/* Overview card */}
                <div className="bg-surface rounded-lg p-5 border border-line space-y-3">
                  <h2 className="text-base font-semibold tracking-tight flex items-center gap-2 text-fg">
                    <Sparkles className="size-4 text-fg-3" strokeWidth={1.75} />
                    Let&apos;s understand this
                  </h2>

                  {parsedMeta?.description ? (
                    <p className="text-sm leading-relaxed text-fg-2">
                      {parsedMeta.description}
                    </p>
                  ) : (
                    <p className="text-sm leading-relaxed text-fg-2">
                      Use the <strong className="text-fg font-medium">AI Teacher</strong> on the right to get a live, interactive explanation of <strong className="text-fg font-medium">{title}</strong>. Ask questions, request analogies, or get step-by-step breakdowns.
                    </p>
                  )}

                  {/* Source badge */}
                  <div className="flex items-center gap-2 pt-1 w-fit max-w-full">
                    <span className="text-xs text-fg-3">Source</span>
                    <span className="chip" style={{ color: meta.color }}>{meta.label}</span>
                    {source.url && (
                      <a href={source.url} target="_blank" rel="noreferrer"
                        className="text-xs text-accent-fg hover:underline truncate max-w-[220px]">
                        {source.url}
                      </a>
                    )}
                  </div>
                </div>

                {/* Break it down — 3 view modes */}
                <BreakItDown sourceTitle={title} sourceMeta={parsedMeta} sourceType={source.sourceType} />

                {/* Key Topics (from roadmap) */}
                {roadmapNodes.length > 0 && (
                  <div className="bg-surface rounded-lg border border-line overflow-hidden">
                    <h3 className="text-sm font-semibold px-5 pt-4 pb-3 text-fg">Key topics</h3>
                    <div className="border-t border-line divide-y divide-line">
                      {roadmapNodes.slice(0, 6).map((node, i) => (
                        <div
                          key={node.id}
                          className="flex items-center justify-between px-5 py-2.5 cursor-pointer hover:bg-hover transition-colors group"
                          onClick={() => handleSelectTopic(node)}
                        >
                          <div className="flex items-center gap-2.5">
                            <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${i === 0 ? 'border-accent/50' : 'border-line-strong'}`}>
                              {i === 0 && <div className="w-1.5 h-1.5 rounded-full bg-accent" />}
                            </div>
                            <span className="text-[13px] font-medium text-fg">{node.label}</span>
                          </div>
                          <ArrowRight className="size-3.5 text-fg-3 group-hover:text-fg transition-colors" strokeWidth={1.75} />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Related concepts (static from roadmap edges) */}
                {roadmapNodes.length > 0 && (
                  <div className="bg-surface rounded-lg border border-line overflow-hidden">
                    <h3 className="text-sm font-semibold px-5 pt-4 pb-3 text-fg">Related concepts</h3>
                    <div className="border-t border-line divide-y divide-line">
                      {roadmapNodes.slice(0, 3).map((node, i) => {
                        const statuses = ['Review', 'Next', 'Soon'];
                        const statusChips = ['chip chip-success', 'chip chip-accent', 'chip'];
                        const statusDots = ['bg-success', 'bg-accent', 'bg-fg-3'];
                        return (
                          <div key={node.id} className="flex items-center justify-between px-5 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <span className={`w-1.5 h-1.5 rounded-full ${statusDots[i]}`} />
                              <span className="text-[13px] text-fg">{node.label}</span>
                            </div>
                            <span className={statusChips[i]}>
                              {statuses[i]}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Key Takeaway (from meta) */}
                {parsedMeta?.summary && (
                  <div className="rounded-lg p-5 bg-surface border border-line border-l-2 border-l-accent">
                    <div className="flex items-center gap-2 mb-2">
                      <Star className="size-3.5 text-fg-3" strokeWidth={1.75} />
                      <h3 className="text-sm font-semibold text-fg">Key takeaway</h3>
                    </div>
                    <p className="text-[13px] leading-relaxed text-fg-2">
                      {typeof parsedMeta.summary === 'string' ? parsedMeta.summary : parsedMeta.summary?.summary}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* ── NOTES TAB ── */}
            {activeTab === 'Notes' && (
              <div className="max-w-4xl">
                <div className="bg-surface rounded-lg border border-line px-8 py-6 min-h-[500px]">
                  <BlockNoteEditor
                    initialContent={noteContent}
                    sourceId={source.$id}
                    onSave={handleSaveNotes as any}
                    placeholder="Start writing or type '/' to see commands…"
                  />
                </div>
              </div>
            )}

            {/* ── SANDBOX TAB ── */}
            {activeTab === 'Sandbox' && (
              <div style={{ height: 'calc(100vh - 200px)', minHeight: 500 }}>
                <CodeSandbox sourceId={source.$id} />
              </div>
            )}

            {/* ── MATH TAB ── */}
            {activeTab === 'Math' && (
              <div style={{ height: 'calc(100vh - 200px)', minHeight: 500 }}>
                <MathWhiteboard sourceId={source.$id} workspaceId={id} />
              </div>
            )}

            {/* ── STUDY GUIDE ── */}
            {activeTab === 'Guide' && (
              <StudyGuidePanel
                sourceId={source.$id}
                onJump={(t: StudyGuideJump) => jumpTo({ timeSeconds: t.timeSeconds, page: t.page, chunkIndex: t.chunkIndex })}
                onAsk={askTutor}
              />
            )}

            {/* ── FLASHCARDS / QUIZ / PRACTICE ── */}
            {activeTab === 'Flashcards' && <FlashcardsView sourceId={source.$id} />}
            {activeTab === 'Quiz' && <QuizView sourceId={source.$id} workspaceId={id} />}
            {activeTab === 'Practice' && <PracticeView sourceId={source.$id} />}

            {!TABS.includes(activeTab) && (
              <div className="empty-state max-w-md mx-auto mt-4">
                <div className="empty-state-icon"><Sparkles className="size-4" strokeWidth={1.75} /></div>
                <h3 className="text-sm font-semibold text-fg">{activeTab}</h3>
                <p className="text-xs text-fg-2 leading-relaxed">
                  Generates as you interact with the source and AI Teacher.
                </p>
              </div>
            )}
          </div>

          {/* Learning Journey bar */}
          <div className="shrink-0 h-10 border-t border-line px-6 flex items-center gap-3 bg-canvas overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
            <span className="text-xs font-medium text-fg-3 shrink-0">Journey</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <CircleCheck className="size-3.5 text-success" strokeWidth={1.75} />
              <span className="text-xs text-fg-2">{meta.label} ingested</span>
            </div>
            <ChevronRight className="size-3 text-fg-3 shrink-0" strokeWidth={1.75} />
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="w-1.5 h-1.5 rounded-full bg-accent" />
              <span className="text-xs text-fg font-medium">Now learning</span>
            </div>
            {roadmapNodes.length > 0 && (
              <>
                <ChevronRight className="size-3 text-fg-3 shrink-0" strokeWidth={1.75} />
                <div className="flex items-center gap-1.5 shrink-0 text-fg-3">
                  <span className="text-xs tabular-nums">{roadmapNodes.length} concepts</span>
                </div>
              </>
            )}
          </div>
        </Panel>

        {/* ── Column 3: AI Panel ── */}
        {aiOpen && (
          <>
            <PanelResizeHandle className="w-px bg-line hover:bg-accent transition-colors cursor-col-resize" />
            <Panel panelRef={aiPanelRef} collapsible defaultSize={25} minSize={15} className="flex flex-col bg-canvas">
              <AssistantPanel
                sourceId={source.$id}
                mode={aiMode}
                onModeChange={setAiMode}
                focusTopic={selectedTopic}
                noteContent={noteContent}
                sourceTitle={title}
                roadmapNodes={assistantRoadmapNodes}
                onSelectNode={(node) => {
                  setSelectedTopic({ id: node.id, label: node.label, description: node.description });
                  setAiMode('teacher');
                }}
                onCitationClick={handleCitationClick}
                pendingPrompt={pendingPrompt}
              />
            </Panel>
          </>
        )}
      </PanelGroup>
      )} {/* end roadmap ternary */}

      <ApiKeyModal
        isOpen={showApiKeyModal}
        onClose={() => setShowApiKeyModal(false)}
        onSaved={() => generateRoadmap(false)}
      />
    </div>
  );
}

/* ─── Break it Down component ─────────────────────────────────── */
function BreakItDown({
  sourceTitle,
  sourceMeta,
  sourceType,
}: {
  sourceTitle: string;
  sourceMeta: any;
  sourceType: string;
}) {
  const [view, setView] = useState<'visual' | 'formula' | 'code'>('visual');
  const views = ['Visual', 'Formula', 'Code'] as const;

  const hasFormula = sourceMeta?.formula || sourceMeta?.equations;
  const hasCode = sourceMeta?.code || sourceType === 'github';

  return (
    <div className="bg-surface rounded-lg border border-line overflow-hidden">
      <div className="flex items-center justify-between px-5 pt-4 pb-3">
        <h3 className="text-sm font-semibold text-fg">Break it down</h3>
        <div className="tabs" role="tablist">
          {views.map(v => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v.toLowerCase()}
              onClick={() => setView(v.toLowerCase() as typeof view)}
              className="tab !h-6 !px-2.5 !text-xs"
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      <div className="px-5 pb-5">
        {view === 'visual' && (
          <div className="space-y-3">
            {/* Visual breakdown */}
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: 'Input', desc: 'Source material', icon: <ArrowRightToLine className="size-4" strokeWidth={1.75} /> },
                { label: 'Process', desc: 'AI analysis & synthesis', icon: <Cpu className="size-4" strokeWidth={1.75} /> },
                { label: 'Output', desc: 'Your understanding', icon: <Check className="size-4" strokeWidth={1.75} /> },
              ].map((item, i) => (
                <div key={i} className="p-3 rounded-md border border-line bg-raised text-center flex flex-col items-center">
                  <div className="mb-1.5 text-fg-2">{item.icon}</div>
                  <p className="text-xs font-medium text-fg">{item.label}</p>
                  <p className="text-[11px] text-fg-3 mt-0.5">{item.desc}</p>
                </div>
              ))}
            </div>
            <p className="text-[13px] text-fg-2 leading-relaxed px-1">
              {sourceMeta?.description || `"${sourceTitle}" transforms how you think about this concept — from passive reading to active understanding.`}
            </p>
          </div>
        )}

        {view === 'formula' && (
          <div className="space-y-3">
            {hasFormula ? (
              <div className="p-4 rounded-md font-mono text-[13px] text-fg bg-canvas border border-line">
                {sourceMeta.formula || sourceMeta.equations}
              </div>
            ) : (
              <div className="p-4 rounded-md text-center border border-dashed border-line-strong">
                <p className="text-xs text-fg-3">
                  Ask the AI Teacher to explain the key formulas from this source.
                </p>
              </div>
            )}
            <div className="space-y-2">
              {(sourceMeta?.keyPoints || []).slice(0, 3).map((point: string, i: number) => (
                <div key={i} className="flex items-start gap-2">
                  <span className="w-1 h-1 rounded-full bg-fg-3 shrink-0 mt-2" />
                  <p className="text-[13px] text-fg-2 leading-relaxed">{point}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {view === 'code' && (
          <div>
            {hasCode ? (
              <pre className="p-4 rounded-md text-[12px] text-fg-2 overflow-x-auto font-mono bg-canvas border border-line">
                {sourceMeta.code || '// Code examples from this source'}
              </pre>
            ) : (
              <div className="p-4 rounded-md text-center border border-dashed border-line-strong">
                <p className="text-xs text-fg-3">
                  Ask the AI Teacher for code examples related to this concept.
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Think about it */}
      {sourceMeta?.insight && (
        <div className="px-5 py-4 border-t border-line">
          <p className="text-xs font-medium text-fg-3 mb-1.5">Think about it</p>
          <p className="text-[13px] text-fg-2 leading-relaxed">{sourceMeta.insight}</p>
        </div>
      )}
    </div>
  );
}
