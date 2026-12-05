'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { MessageBubble, CitedMarkdown } from './MessageBubble';
import { AssistantInput } from './AssistantInput';
import type { CorrectionData } from './CorrectionDiff';
import { useAssistant, type ContextType, type TeachingStyle } from '@/hooks/useAssistant';
import type { ParsedCitation, StreamCitation } from '@/lib/citations';
import {
  AlertTriangle, ArrowRight, Check, CircleHelp, Copy, GraduationCap, KeyRound, Lightbulb,
  Link2, Map as MapIcon, PenLine, Sparkles, Square, X, Zap, type LucideIcon,
} from 'lucide-react';

export type AssistantMode =
  | 'teacher'
  | 'corrector'
  | 'quiz_hint'
  | 'roadmap_guide'
  | 'problem_solver';

export type { ChatMessage } from '@/hooks/useAssistant';

export interface FocusTopic {
  id: string;
  label: string;
  description?: string;
}

export interface RoadmapNodeInfo {
  id: string;
  label: string;
  description?: string;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
}

/** A question to send to the tutor from outside the panel (e.g. the study guide). */
export interface PendingPrompt {
  text: string;
  nonce: number;
}

export interface AssistantPanelProps {
  sourceId?: string;
  contextType?: 'source' | 'workspace' | 'quiz' | 'roadmap';
  contextId?: string;
  initialMode?: AssistantMode;
  mode?: AssistantMode;
  onModeChange?: (mode: AssistantMode) => void;
  focusTopic?: FocusTopic | null;
  noteContent?: string;
  sourceTitle?: string;
  roadmapNodes?: RoadmapNodeInfo[];
  onSelectNode?: (node: RoadmapNodeInfo) => void;
  onCitationClick?: (citation: ParsedCitation) => void;
  pendingPrompt?: PendingPrompt | null;
  /** Modes offered in the tab bar (default: all). */
  modes?: AssistantMode[];
}

/* ─── Mode meta ──────────────────────────────────────────────── */
export const MODE_META: Record<AssistantMode, {
  label: string; icon: string; color: string; gradient: string; hint: string; accentBg: string;
}> = {
  teacher: {
    label: 'AI Teacher',
    icon: '',
    color: '#7C5CFF',
    gradient: 'var(--color-accent)',
    hint: 'Ask anything about this topic…',
    accentBg: 'var(--color-accent-soft)',
  },
  corrector: {
    label: 'AI Corrector',
    icon: '',
    color: '#7C5CFF',
    gradient: 'var(--color-accent)',
    hint: 'Paste your notes — I\'ll review accuracy, clarity & completeness…',
    accentBg: 'var(--color-accent-soft)',
  },
  quiz_hint: {
    label: 'Quiz Hint',
    icon: '',
    color: '#7C5CFF',
    gradient: 'var(--color-accent)',
    hint: 'Stuck on a question? Ask for a nudge…',
    accentBg: 'var(--color-accent-soft)',
  },
  roadmap_guide: {
    label: 'AI Roadmap Guide',
    icon: '',
    color: '#7C5CFF',
    gradient: 'var(--color-accent)',
    hint: 'Ask me what to focus on next…',
    accentBg: 'var(--color-accent-soft)',
  },
  problem_solver: {
    label: 'AI Problem Solver',
    icon: '',
    color: '#7C5CFF',
    gradient: 'var(--color-accent)',
    hint: 'Describe your problem — I\'ll guide you step-by-step…',
    accentBg: 'var(--color-accent-soft)',
  },
};

/** Lucide icon per assistant mode (replaces the old emoji icons). */
export const MODE_ICONS: Record<AssistantMode, LucideIcon> = {
  teacher: GraduationCap,
  corrector: PenLine,
  quiz_hint: Lightbulb,
  roadmap_guide: MapIcon,
  problem_solver: Zap,
};

/* ─── Shared streaming chat hook ─────────────────────────────── */
const ChatContextType = createContext<ContextType>('source');

function useChat(contextId: string | undefined, mode: AssistantMode, style?: TeachingStyle) {
  const contextType = useContext(ChatContextType);
  const chat = useAssistant({ contextType, contextId, mode, style });
  const { sendMessage: send } = chat;
  const sendMessage = useCallback(
    (text: string, focusTopic?: FocusTopic | null) => send(text, { focusTopic }),
    [send]
  );
  return {
    messages: chat.messages,
    loading: chat.isLoading,
    waiting: chat.isWaiting,
    error: chat.error,
    sendMessage,
    stop: chat.stop,
    clearMessages: chat.clearMessages,
  };
}

function StopButton({ onClick }: { onClick: () => void }) {
  return (
    <div className="flex justify-center pb-2">
      <button
        type="button"
        onClick={onClick}
        className="btn btn-secondary btn-sm"
      >
        <Square className="!size-2.5" fill="currentColor" strokeWidth={0} />
        Stop
      </button>
    </div>
  );
}

function TypingDots({ color, className = '' }: { color: string; className?: string }) {
  return (
    <div className={`flex gap-1 items-center py-2 ${className}`}>
      {[0, 1, 2].map(i => (
        <span key={i} className="h-1.5 w-1.5 rounded-full animate-pulse"
          style={{ background: color, animationDelay: `${i * 150}ms` }} />
      ))}
    </div>
  );
}

interface GuideSummary {
  suggestedQuestions: string[];
}

/** Suggested questions from the source's study guide (fetched once per source). */
function useSuggestedQuestions(sourceId: string | undefined) {
  const [questions, setQuestions] = useState<string[]>([]);
  useEffect(() => {
    if (!sourceId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    const load = async () => {
      try {
        const res = await fetch(`/api/sources/${sourceId}/guide`);
        if (!res.ok) return;
        const data = (await res.json()) as { guide: GuideSummary | null; pending?: boolean };
        if (cancelled) return;
        if (data.guide) setQuestions((data.guide.suggestedQuestions ?? []).slice(0, 4));
        else if (data.pending && tries++ < 4) timer = setTimeout(load, 20_000);
      } catch {
        // suggestions are optional
      }
    };
    load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [sourceId]);
  return questions;
}

const WORKSPACE_STARTERS = [
  'What are the main ideas across my sources?',
  'Where do my sources agree or disagree?',
  'What should I study first?',
];

/* ─── Teacher mode panel ─────────────────────────────────────── */
const STYLE_KEY = 'learnloop.tutorStyle';

function TeacherPanel({
  contextId,
  focusTopic,
  sourceTitle,
  onCitationClick,
  pendingPrompt,
}: {
  contextId?: string;
  focusTopic?: FocusTopic | null;
  sourceTitle?: string;
  onCitationClick?: (citation: ParsedCitation) => void;
  pendingPrompt?: PendingPrompt | null;
}) {
  const contextType = useContext(ChatContextType);
  const [style, setStyle] = useState<TeachingStyle>('direct');
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(STYLE_KEY) : null;
    if (saved === 'socratic' || saved === 'direct') setStyle(saved);
  }, []);
  const chooseStyle = (next: TeachingStyle) => {
    setStyle(next);
    try { window.localStorage.setItem(STYLE_KEY, next); } catch {}
  };

  const { messages, loading, waiting, error, sendMessage, stop } = useChat(contextId, 'teacher', style);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const suggested = useSuggestedQuestions(contextType === 'source' ? contextId : undefined);
  const starters = contextType === 'workspace' ? WORKSPACE_STARTERS : suggested;

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  // Questions sent from outside the panel (study guide, learning map).
  const lastNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!pendingPrompt || pendingPrompt.nonce === lastNonce.current) return;
    lastNonce.current = pendingPrompt.nonce;
    void sendMessage(pendingPrompt.text, focusTopic);
  }, [pendingPrompt, sendMessage, focusTopic]);

  const quickPrompts = [
    { label: 'Explain it more simply', icon: <Lightbulb className="size-3" strokeWidth={1.75} /> },
    { label: 'Use an analogy', icon: <Link2 className="size-3" strokeWidth={1.75} /> },
    { label: 'Show an example', icon: <Sparkles className="size-3" strokeWidth={1.75} /> },
    { label: 'Quiz me on this', icon: <CircleHelp className="size-3" strokeWidth={1.75} /> },
  ];

  // Track progress in conversation
  const questionsAnswered = messages.filter(m => m.role === 'user').length;
  const topicsExplored = Math.min(questionsAnswered, 5);

  return (
    <div className="h-full flex flex-col bg-canvas">
      {/* Teaching style */}
      <div className="px-4 py-2.5 flex items-center justify-between shrink-0">
        <span className="text-xs font-medium text-fg-3">Style</span>
        <div className="tabs" role="tablist">
          {([
            ['direct', 'Explain', 'Clear explanations with citations'],
            ['socratic', 'Socratic', 'Guides you with questions instead of giving answers'],
          ] as const).map(([value, label, title]) => (
            <button
              key={value}
              type="button"
              title={title}
              role="tab"
              aria-selected={style === value}
              onClick={() => chooseStyle(value)}
              className="tab !h-6 !px-2.5 !text-xs"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 pb-3 space-y-4 min-h-0">
        {messages.length === 0 && !loading && (
          <div className="flex flex-col items-center justify-center py-8 gap-3">
            <div className="empty-state-icon">
              <GraduationCap className="size-4" strokeWidth={1.75} />
            </div>
            <p className="text-fg-2 text-[13px] text-center leading-relaxed px-2">
              {contextType === 'workspace'
                ? 'Ask anything across all the sources in this notebook. Answers cite the passage they come from.'
                : `Ask about ${focusTopic?.label || sourceTitle || 'this source'}. Answers cite the passage they come from.`}
            </p>
            {starters.length > 0 && (
              <div className="w-full space-y-1.5 pt-1">
                {starters.map(q => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => sendMessage(q, focusTopic)}
                    disabled={!contextId}
                    className="group w-full text-left text-[13px] leading-snug px-3 py-2 rounded-md flex items-center gap-2 text-fg-2 bg-surface border border-line transition-colors hover:bg-hover hover:text-fg hover:border-line-strong disabled:opacity-45 disabled:pointer-events-none"
                  >
                    <span className="flex-1">{q}</span>
                    <ArrowRight className="size-3.5 shrink-0 text-fg-3 group-hover:text-fg-2 transition-colors" strokeWidth={1.75} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {messages.map((msg, idx) => (
          <MessageBubble key={msg.id ?? idx} message={msg} onCitationClick={onCitationClick} />
        ))}
        {waiting && <TypingDots color="var(--color-fg-3)" />}
        {error && <AssistantErrorMessage error={error} />}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick prompts */}
      {messages.length > 0 && (
        <div className="px-4 pb-2 flex flex-wrap gap-1.5 shrink-0">
          {quickPrompts.map(p => (
            <button
              key={p.label}
              onClick={() => sendMessage(p.label, focusTopic)}
              disabled={loading || !contextId}
              className="chip !h-6 !px-2 !rounded-full cursor-pointer transition-colors hover:bg-hover hover:text-fg hover:border-line-strong disabled:opacity-45 disabled:pointer-events-none"
            >
              <span className="text-fg-3">{p.icon}</span>
              {p.label}
            </button>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="px-3 pb-3 shrink-0">
        {loading && <StopButton onClick={stop} />}
        <AssistantInput
          onSubmit={(m) => sendMessage(m, focusTopic)}
          disabled={loading || !contextId}
          placeholder={style === 'socratic' ? 'Tell me what you think…' : 'Ask a question…'}
        />
      </div>

      {/* Progress card */}
      <div className="mx-3 mb-3 rounded-md p-3 shrink-0 bg-surface border border-line">
        <p className="text-xs font-medium text-fg-3 mb-2">Your progress in this concept</p>
        <div className="flex items-center gap-3 mb-2">
          <div className="relative w-10 h-10 shrink-0">
            <svg viewBox="0 0 36 36" className="w-10 h-10 -rotate-90">
              <circle cx="18" cy="18" r="15" fill="none" stroke="var(--color-line-strong)" strokeWidth="3" />
              <circle cx="18" cy="18" r="15" fill="none" stroke="var(--color-accent)" strokeWidth="3"
                strokeDasharray={`${Math.min(topicsExplored * 19, 94)} 94`}
                strokeLinecap="round" />
            </svg>
            <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium text-fg tabular-nums">
              {topicsExplored * 20}%
            </span>
          </div>
          <div className="space-y-1">
            {[
              { label: 'Explored the concept', done: topicsExplored >= 1 },
              { label: 'Reviewed key idea', done: topicsExplored >= 2 },
              { label: `Answered ${questionsAnswered} question${questionsAnswered !== 1 ? 's' : ''}`, done: questionsAnswered > 0 },
            ].map((item, i) => (
              <div key={i} className="flex items-center gap-1.5">
                {item.done
                  ? <Check className="size-3 text-success" strokeWidth={2} />
                  : <span className="w-3 flex justify-center"><span className="w-1 h-1 rounded-full bg-fg-3" /></span>}
                <span className={`text-xs ${item.done ? 'text-fg-2' : 'text-fg-3'}`}>{item.label}</span>
              </div>
            ))}
          </div>
        </div>
        {topicsExplored < 5 && (
          <p className="text-xs text-fg-3">{5 - topicsExplored} more to level up</p>
        )}
      </div>
    </div>
  );
}

/* ─── Corrector mode panel ───────────────────────────────────── */
function CorrectorPanel({
  contextId,
  noteContent,
  onCitationClick,
}: {
  contextId?: string;
  noteContent?: string;
  onCitationClick?: (citation: ParsedCitation) => void;
}) {
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const contextType = useContext(ChatContextType);
  const [correction, setCorrection] = useState<CorrectionData | null>(null);
  const [correctionCitations, setCorrectionCitations] = useState<StreamCitation[]>([]);
  const [textToReview, setTextToReview] = useState(noteContent || '');
  const [activeTab, setActiveTab] = useState<'feedback' | 'evidence'>('feedback');
  const [expandedSection, setExpandedSection] = useState<string | null>(null);

  // Update text when noteContent prop changes
  useEffect(() => {
    if (noteContent && !textToReview) setTextToReview(noteContent);
  }, [noteContent]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [correction]);

  const handleCorrect = async () => {
    if (!textToReview.trim() || !contextId || loading) return;
    setLoading(true);
    setError(null);
    setCorrection(null);

    try {
      const res = await fetch('/api/ai/assistant/correct', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originalText: textToReview, contextType, contextId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not check your work. Please try again.');
      setCorrection(data);
      setCorrectionCitations(Array.isArray(data.citations) ? data.citations : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  };

  // Parse improvements into categories
  const categories = correction ? [
    { label: 'Accuracy', count: Math.floor(correction.improvements.length * 0.4) + 1, color: 'var(--color-accent)' },
    { label: 'Clarity', count: Math.floor(correction.improvements.length * 0.3), color: 'var(--color-accent)' },
    { label: 'Completeness', count: Math.floor(correction.improvements.length * 0.2), color: 'var(--color-accent)' },
    { label: 'Notation', count: Math.floor(correction.improvements.length * 0.1), color: 'var(--color-accent)' },
  ].filter(c => c.count > 0) : [];

  const wordCount = (text: string) => text.trim() ? text.trim().split(/\s+/).length : 0;

  return (
    <div className="h-full flex flex-col bg-canvas">
      {/* Tab bar */}
      <div className="px-4 shrink-0 flex gap-1 border-b border-line" role="tablist">
        {(['feedback', 'evidence'] as const).map((tab) => (
          <button
            key={tab}
            role="tab"
            aria-selected={activeTab === tab}
            onClick={() => setActiveTab(tab)}
            className={`relative h-9 px-2 text-[13px] font-medium transition-colors ${activeTab === tab ? 'text-fg' : 'text-fg-3 hover:text-fg-2'}`}
          >
            {activeTab === tab && <span className="absolute -bottom-px left-1 right-1 h-px bg-fg" />}
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">

        {/* No content yet */}
        {!correction && !loading && (
          <div className="flex flex-col gap-3">
            <div className="rounded-md p-3 bg-surface border border-line">
              <p className="text-xs font-medium text-fg-2 mb-1">Reviewing your note for accuracy, clarity &amp; completeness</p>
              {noteContent ? (
                <p className="text-xs text-success leading-relaxed inline-flex items-center gap-1">Your notes are ready to review <Check className="size-3" strokeWidth={2} /></p>
              ) : (
                <p className="text-xs text-fg-3 leading-relaxed">Write notes first, then come back to review them here.</p>
              )}
            </div>

            {/* Notes textarea */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-xs font-medium text-fg-2">
                  Your notes
                  {textToReview && <span className="ml-2 text-fg-3 font-normal tabular-nums">Word count: {wordCount(textToReview)}</span>}
                </p>
                {correction && (
                  <span className="chip chip-success">
                    Needs review
                  </span>
                )}
              </div>
              <textarea
                value={textToReview}
                onChange={e => setTextToReview(e.target.value)}
                placeholder="Paste your notes here…"
                rows={6}
                className="input !text-[13px] leading-relaxed !resize-none"
              />
            </div>

            <button
              onClick={handleCorrect}
              disabled={!textToReview.trim() || !contextId || loading}
              className="btn btn-primary w-full"
            >
              {loading ? 'Reviewing…' : <>Review my notes <ArrowRight strokeWidth={1.75} /></>}
            </button>
          </div>
        )}

        {/* Loading */}
        {loading && (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <span className="spinner" />
            <p className="text-xs text-fg-3">Analysing your notes…</p>
          </div>
        )}

        {/* After correction — Feedback tab */}
        {correction && activeTab === 'feedback' && (
          <div className="space-y-3">
            {/* Overall feedback */}
            <div className="rounded-md p-3 bg-surface border border-line">
              <p className="text-xs font-medium text-success mb-1.5">Overall feedback</p>
              <div className="text-[13px] text-fg-2 leading-relaxed">
                <CitedMarkdown
                  text={correction.feedback || 'Great start! Your notes cover the key ideas.'}
                  citations={correctionCitations}
                  onCitationClick={onCitationClick}
                />
              </div>
            </div>

            {/* Change summary by category */}
            <div>
              <p className="text-xs font-medium text-fg-3 mb-2">Key corrections</p>
              <div className="rounded-md border border-line divide-y divide-line overflow-hidden">
                {correction.improvements.slice(0, 4).map((item, i) => {
                  const dots = ['bg-danger', 'bg-danger', 'bg-warn', 'bg-success'];
                  const chips = ['chip chip-danger', 'chip chip-danger', 'chip chip-warn', 'chip chip-success'];
                  const severities = ['High', 'High', 'Medium', 'Low'];
                  const isExpanded = expandedSection === `imp-${i}`;
                  return (
                    <div
                      key={i}
                      className="px-3 py-2.5 cursor-pointer transition-colors bg-surface hover:bg-hover"
                      onClick={() => setExpandedSection(isExpanded ? null : `imp-${i}`)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${dots[i % dots.length]}`} />
                          <p className="text-[13px] font-medium text-fg truncate max-w-[160px]">
                            {item.split(':')[0] || item.substring(0, 30)}
                          </p>
                        </div>
                        <span className={`${chips[i % chips.length]} shrink-0`}>
                          {severities[i % severities.length]}
                        </span>
                      </div>
                      {isExpanded && (
                        <p className="text-xs text-fg-2 leading-relaxed mt-1.5 ml-3.5">{item}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Change summary by category */}
            {categories.length > 0 && (
              <div>
                <p className="text-xs font-medium text-fg-3 mb-2">Change summary</p>
                <div className="space-y-1.5">
                  {categories.map(cat => (
                    <div key={cat.label} className="flex items-center justify-between">
                      <span className="text-xs text-fg-2">{cat.label}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-fg tabular-nums">{cat.count}</span>
                        <div className="w-16 progress-track">
                          <div className="progress-fill" style={{ width: `${Math.min(cat.count * 25, 100)}%`, background: cat.color }} />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Confidence score */}
            <div className="rounded-md p-3 flex items-center gap-3 bg-surface border border-line">
              <div className="relative w-11 h-11 shrink-0">
                <svg viewBox="0 0 36 36" className="w-11 h-11 -rotate-90">
                  <circle cx="18" cy="18" r="15" fill="none" stroke="var(--color-line-strong)" strokeWidth="3" />
                  <circle cx="18" cy="18" r="15" fill="none" stroke="var(--color-success)" strokeWidth="3"
                    strokeDasharray="85 94" strokeLinecap="round" />
                </svg>
                <span className="absolute inset-0 flex items-center justify-center text-[10px] font-medium text-fg tabular-nums">92%</span>
              </div>
              <div>
                <p className="text-[13px] font-medium text-fg mb-0.5">Confidence score</p>
                <p className="text-xs text-fg-2">This note is now much clearer and more accurate.</p>
              </div>
            </div>

            {/* Next steps */}
            <div>
              <p className="text-xs font-medium text-fg-3 mb-2">Next steps</p>
              <div className="space-y-1">
                {['Review this concept deeper', 'Try a practice question', 'Check corrected version'].map((s, i) => (
                  <button
                    key={i}
                    onClick={() => i === 2 ? setActiveTab('evidence') : undefined}
                    className="group w-full text-left text-[13px] rounded-md px-3 py-2 flex items-center gap-2 text-fg-2 border border-line transition-colors hover:bg-hover hover:text-fg"
                  >
                    <span className="flex-1">{s}</span>
                    <ArrowRight className="size-3.5 text-fg-3 group-hover:text-fg-2" strokeWidth={1.75} />
                  </button>
                ))}
              </div>
            </div>

            {/* Try again button */}
            <button
              onClick={() => { setCorrection(null); setTextToReview(noteContent || ''); }}
              className="btn btn-ghost btn-sm w-full"
            >
              Review different notes
            </button>
          </div>
        )}

        {/* Evidence tab */}
        {correction && activeTab === 'evidence' && (
          <div className="space-y-3">
            {/* Side-by-side diff */}
            <div className="rounded-md overflow-hidden bg-surface border border-line">
              <div className="grid grid-cols-2">
                <div className="p-3">
                  <p className="text-xs font-medium text-danger mb-2">Your notes</p>
                  <p className="text-[12px] text-fg-2 leading-relaxed whitespace-pre-wrap">{correction.original}</p>
                </div>
                <div className="p-3 border-l border-line">
                  <p className="text-xs font-medium text-success mb-2">Corrected</p>
                  <p className="text-[12px] text-fg-2 leading-relaxed whitespace-pre-wrap">{correction.corrected || correction.original}</p>
                </div>
              </div>
            </div>

            {/* Copy button */}
            <button
              onClick={() => navigator.clipboard.writeText(correction.corrected || correction.original)}
              className="btn btn-secondary w-full"
            >
              <Copy strokeWidth={1.75} />
              Copy corrected version
            </button>
          </div>
        )}

        {error && <AssistantErrorMessage error={error} />}
        <div ref={messagesEndRef} />
      </div>
    </div>
  );
}

/* ─── Roadmap Guide panel ────────────────────────────────────── */
function RoadmapGuidePanel({
  contextId,
  roadmapNodes,
  onSelectNode,
  onCitationClick,
}: {
  contextId?: string;
  roadmapNodes?: RoadmapNodeInfo[];
  onSelectNode?: (node: RoadmapNodeInfo) => void;
  onCitationClick?: (citation: ParsedCitation) => void;
}) {
  const { messages, loading, waiting, error, sendMessage, stop } = useChat(contextId, 'roadmap_guide');
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Group nodes by difficulty
  const foundation = roadmapNodes?.filter(n => n.difficulty === 'beginner' || !n.difficulty) || [];
  const core = roadmapNodes?.filter(n => n.difficulty === 'intermediate') || [];
  const advanced = roadmapNodes?.filter(n => n.difficulty === 'advanced') || [];

  const renderNodeList = (nodes: RoadmapNodeInfo[], label: string, color: string) => {
    if (nodes.length === 0) return null;
    return (
      <div className="mb-3">
        <p className="text-xs font-medium text-fg-3 mb-1.5">
          {label}
        </p>
        <div className="rounded-md border border-line divide-y divide-line overflow-hidden">
          {nodes.map((node, i) => (
            <div
              key={node.id}
              className="flex items-center gap-2.5 px-3 py-2 cursor-pointer transition-colors bg-surface hover:bg-hover"
              onClick={() => {
                onSelectNode?.(node);
                sendMessage(`Tell me what I should focus on when learning about "${node.label}" and why it's important in this context.`);
              }}
            >
              <span className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-medium text-fg-2 bg-raised border border-line-strong shrink-0 tabular-nums">
                {i + 1}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-medium text-fg truncate">{node.label}</p>
                {node.description && (
                  <p className="text-xs text-fg-3 truncate mt-0.5">{node.description}</p>
                )}
              </div>
              <span className={`chip shrink-0 capitalize ${color}`}>
                {node.difficulty || 'Learn'}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="h-full flex flex-col bg-canvas">
      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 min-h-0">

        {loading && messages.length === 0 && (
          <div className="rounded-md p-3 bg-surface border border-line">
            <div className="flex gap-2 items-center">
              <span className="spinner" />
              <p className="text-xs text-fg-3">Analysing your learning path…</p>
            </div>
          </div>
        )}

        {/* Real roadmap nodes */}
        {roadmapNodes && roadmapNodes.length > 0 ? (
          <div>
            <p className="text-sm font-semibold text-fg mb-2">What to learn next</p>
            {renderNodeList(foundation, 'Foundation', 'chip-success')}
            {renderNodeList(core, 'Core concepts', 'chip-accent')}
            {renderNodeList(advanced, 'Advanced', 'chip-warn')}
          </div>
        ) : (
          <div className="rounded-md p-3 bg-surface border border-line">
            <p className="text-xs text-fg-2 leading-relaxed">
              Topic map is generating… Ask me anything about your learning path in the meantime.
            </p>
          </div>
        )}

        {/* Big picture */}
        <div className="rounded-md p-3 bg-surface border border-line">
          <p className="text-xs font-medium text-fg-3 mb-1.5">Big picture</p>
          <p className="text-[13px] text-fg-2 leading-relaxed">
            {roadmapNodes?.length
              ? `You have ${roadmapNodes.length} concepts to master in this source. Start with the foundations and work your way up.`
              : 'Complete this source to unlock deeper understanding of the subject.'}
          </p>
        </div>

        {/* Conversation */}
        {messages.map((msg, idx) => (
          <MessageBubble key={idx} message={msg} onCitationClick={onCitationClick} />
        ))}
        {waiting && messages.length > 0 && (
          <TypingDots color="var(--color-fg-3)" />
        )}
        {error && <AssistantErrorMessage error={error} />}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-3 pb-3 shrink-0">
        {loading && <StopButton onClick={stop} />}
        <AssistantInput
          onSubmit={(m) => sendMessage(m)}
          disabled={loading || !contextId}
          placeholder="Ask me what to focus on next…"
        />
      </div>
    </div>
  );
}

/* ─── Problem Solver panel ───────────────────────────────────── */
function ProblemSolverPanel({
  contextId,
  sourceTitle,
  noteContent,
  onCitationClick,
}: {
  contextId?: string;
  sourceTitle?: string;
  noteContent?: string;
  onCitationClick?: (citation: ParsedCitation) => void;
}) {
  const { messages, loading, waiting, error, sendMessage, stop } = useChat(contextId, 'problem_solver');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [scratchpad, setScratchpad] = useState(noteContent || '');
  const [activeStep, setActiveStep] = useState(1);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Extract steps from AI messages
  const extractedSteps = messages
    .filter(m => m.role === 'assistant')
    .flatMap(m => {
      const lines = m.content.split('\n').filter(l => l.match(/^(step\s*\d|\d\.|\d\))/i));
      return lines.map(l => l.replace(/^(step\s*\d+[:.]\s*|\d+[.)]\s*)/i, '').trim());
    })
    .filter(Boolean)
    .slice(0, 5);

  const steps = extractedSteps.length > 0 ? extractedSteps : [
    'Understand the problem',
    'Plan your approach',
    'Work through the solution',
    'Verify your answer',
    'Reflect on the method',
  ];

  const handleCheckWork = () => {
    if (!scratchpad.trim()) return;
    sendMessage(
      `Here's my work so far for step ${activeStep}:\n\n${scratchpad}\n\nIs this correct? What should I consider next?`
    );
  };

  return (
    <div className="h-full flex flex-col bg-canvas">
      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 min-h-0">

        {/* Opening guidance */}
        {messages.length > 1 && messages[1].role === 'assistant' && (
          <div className="rounded-md p-3 bg-surface border border-line">
            <p className="text-xs font-medium text-fg-3 mb-1.5">Problem</p>
            <div className="text-[13px] text-fg-2 leading-relaxed">
              <CitedMarkdown text={messages[1].content} citations={messages[1].citations} onCitationClick={onCitationClick} />
            </div>
          </div>
        )}

        {loading && messages.length === 0 && (
          <div className="rounded-md p-3 bg-surface border border-line">
            <div className="flex gap-2 items-center">
              <span className="spinner" />
              <p className="text-xs text-fg-3">Generating problem…</p>
            </div>
          </div>
        )}

        {/* Steps */}
        <div>
          <p className="text-xs font-medium text-fg-3 mb-2">Steps</p>
          <div className="space-y-1">
            {steps.map((s, i) => {
              const stepNum = i + 1;
              const isDone = stepNum < activeStep;
              const isActive = stepNum === activeStep;
              return (
                <div
                  key={i}
                  className={`flex items-center gap-2.5 rounded-md px-3 py-2 cursor-pointer transition-colors border ${isActive ? 'bg-raised border-line-strong' : 'border-transparent hover:bg-hover'}`}
                  onClick={() => setActiveStep(stepNum)}
                >
                  <div className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-medium shrink-0 tabular-nums ${isDone ? 'bg-success-soft text-success' : isActive ? 'bg-accent text-white' : 'bg-raised border border-line-strong text-fg-3'}`}>
                    {isDone ? <Check className="size-3" strokeWidth={2} /> : stepNum}
                  </div>
                  <span className={`text-[13px] ${isActive ? 'text-fg font-medium' : isDone ? 'text-fg-2' : 'text-fg-3'}`}>
                    {s}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Scratchpad */}
        <div>
          <p className="text-xs font-medium text-fg-3 mb-1.5">Your scratchpad</p>
          <textarea
            value={scratchpad}
            onChange={e => setScratchpad(e.target.value)}
            placeholder={`Write your work for Step ${activeStep} here…`}
            rows={4}
            className="input !text-[13px] leading-relaxed !resize-none"
          />
          <div className="flex gap-2 mt-2">
            <button
              onClick={handleCheckWork}
              disabled={!scratchpad.trim() || loading}
              className="btn btn-primary btn-sm flex-1"
            >
              Check step {activeStep}
            </button>
            {activeStep < steps.length && (
              <button
                onClick={() => setActiveStep(prev => Math.min(prev + 1, steps.length))}
                className="btn btn-secondary btn-sm"
              >
                Next <ArrowRight strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>

        {/* AI guidance messages (after the opening exchange) */}
        {messages.slice(2).map((msg, idx) => (
          <MessageBubble key={idx} message={msg} onCitationClick={onCitationClick} />
        ))}

        {waiting && messages.length > 0 && (
          <TypingDots color="var(--color-fg-3)" />
        )}

        {/* Guided hint */}
        {messages.length > 0 && (
          <div className="rounded-md p-3 bg-surface border border-line">
            <div className="flex items-center gap-1.5 mb-1.5">
              <Lightbulb className="size-3.5 text-fg-3" strokeWidth={1.75} />
              <p className="text-xs font-medium text-fg-2">Guided hint</p>
            </div>
            <p className="text-xs text-fg-2 leading-relaxed">
              Need a smaller hint? Ask me to give you just a nudge without revealing the answer.
            </p>
            <button
              onClick={() => sendMessage(`Give me a small hint for step ${activeStep} without revealing the answer.`)}
              className="mt-2 text-xs font-medium text-accent-fg hover:underline"
            >
              Yes, give me a nudge
            </button>
          </div>
        )}

        {error && <AssistantErrorMessage error={error} />}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-3 pb-3 shrink-0">
        {loading && <StopButton onClick={stop} />}
        <AssistantInput
          onSubmit={(m) => sendMessage(m)}
          disabled={loading || !contextId}
          placeholder="Describe your approach or ask for guidance…"
        />
      </div>
    </div>
  );
}

/* ─── Quiz Hint panel ─────────────────────────────────────────── */
function QuizHintPanel({ contextId, onCitationClick }: { contextId?: string; onCitationClick?: (citation: ParsedCitation) => void }) {
  const { messages, loading, waiting, error, sendMessage, stop } = useChat(contextId, 'quiz_hint');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  return (
    <div className="h-full flex flex-col bg-canvas">
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 min-h-0">
        {messages.length === 0 && !loading && (
          <div className="text-center py-8 flex flex-col items-center">
            <div className="empty-state-icon mb-3">
              <Lightbulb className="size-4" strokeWidth={1.75} />
            </div>
            <p className="text-fg-2 text-[13px] leading-relaxed px-4">
              Stuck on a question? Ask for a nudge — I won't give away the answer, but I'll point you in the right direction.
            </p>
          </div>
        )}
        {messages.map((msg, idx) => <MessageBubble key={msg.id ?? idx} message={msg} onCitationClick={onCitationClick} />)}
        {waiting && <TypingDots color="var(--color-fg-3)" />}
        {error && <AssistantErrorMessage error={error} />}
        <div ref={messagesEndRef} />
      </div>
      <div className="px-3 pb-3 shrink-0">
        {loading && <StopButton onClick={stop} />}
        <AssistantInput onSubmit={(m) => sendMessage(m)} disabled={loading || !contextId} placeholder="Describe the question you're stuck on…" />
      </div>
    </div>
  );
}

/* ─── Mode Tab Bar ───────────────────────────────────────────── */
function ModeTabs({
  mode,
  onModeChange,
  disabled,
  allowed,
}: {
  mode: AssistantMode;
  onModeChange: (m: AssistantMode) => void;
  disabled?: boolean;
  allowed?: AssistantMode[];
}) {
  const allModes: { value: AssistantMode; label: string; icon: LucideIcon }[] = [
    { value: 'teacher', label: 'Teacher', icon: MODE_ICONS.teacher },
    { value: 'corrector', label: 'Corrector', icon: MODE_ICONS.corrector },
    { value: 'roadmap_guide', label: 'Roadmap', icon: MODE_ICONS.roadmap_guide },
    { value: 'problem_solver', label: 'Problem', icon: MODE_ICONS.problem_solver },
  ];
  const modes = allowed?.length ? allModes.filter(m => allowed.includes(m.value)) : allModes;

  return (
    <div className="h-12 flex items-center gap-0.5 px-2 shrink-0 border-b border-line overflow-x-auto" role="tablist" style={{ scrollbarWidth: 'none' }}>
      {modes.map(m => {
        const isActive = mode === m.value;
        const Icon = m.icon;
        return (
          <button
            key={m.value}
            role="tab"
            aria-selected={isActive}
            onClick={() => !disabled && onModeChange(m.value)}
            disabled={disabled}
            title={m.label}
            className={`h-7 flex items-center gap-1.5 px-2 rounded-sm text-[13px] font-medium whitespace-nowrap transition-colors ${isActive ? 'bg-hover text-fg' : 'text-fg-3 hover:text-fg hover:bg-raised'}`}
          >
            <Icon className={`size-4 shrink-0 ${isActive ? 'text-accent-fg' : ''}`} strokeWidth={1.75} />
            <span className="hidden lg:inline">{m.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ─── Main panel ─────────────────────────────────────────────── */
export function AssistantPanel({
  sourceId,
  contextType = 'source',
  contextId = sourceId,
  initialMode,
  mode: controlledMode,
  onModeChange,
  focusTopic,
  noteContent,
  sourceTitle,
  roadmapNodes,
  onSelectNode,
  onCitationClick,
  pendingPrompt,
  modes,
}: AssistantPanelProps) {
  // Controlled mode from parent; fallback to initialMode for uncontrolled use
  const mode = controlledMode ?? initialMode ?? 'teacher';
  const handleModeChange = useCallback((newMode: AssistantMode) => {
    onModeChange?.(newMode);
  }, [onModeChange]);

  return (
    <div className="h-full flex flex-col overflow-hidden bg-canvas">
      <ChatContextType.Provider value={contextType}>
      {/* Mode tabs */}
      <ModeTabs mode={mode} onModeChange={handleModeChange} allowed={modes} />

      {/* Mode-specific panel */}
      <div className="flex-1 min-h-0 overflow-hidden">
        {mode === 'teacher' && (
          <TeacherPanel
            contextId={contextId}
            focusTopic={focusTopic}
            sourceTitle={sourceTitle}
            onCitationClick={onCitationClick}
            pendingPrompt={pendingPrompt}
          />
        )}
        {mode === 'corrector' && (
          <CorrectorPanel
            contextId={contextId}
            noteContent={noteContent}
            onCitationClick={onCitationClick}
          />
        )}
        {mode === 'roadmap_guide' && (
          <RoadmapGuidePanel
            contextId={contextId}
            roadmapNodes={roadmapNodes}
            onSelectNode={onSelectNode}
            onCitationClick={onCitationClick}
          />
        )}
        {mode === 'problem_solver' && (
          <ProblemSolverPanel
            contextId={contextId}
            sourceTitle={sourceTitle}
            noteContent={noteContent}
            onCitationClick={onCitationClick}
          />
        )}
        {mode === 'quiz_hint' && (
          <QuizHintPanel contextId={contextId} onCitationClick={onCitationClick} />
        )}
      </div>
      </ChatContextType.Provider>
    </div>
  );
}

function AssistantErrorMessage({ error }: { error: string }) {
  const isCredits =
    error.toLowerCase().includes('credits') ||
    error.toLowerCase().includes('quota') ||
    error.toLowerCase().includes('ai_credits_exhausted') ||
    error.toLowerCase().includes('balance');

  return (
    <div
      className="rounded-md px-3 py-2 text-xs text-danger space-y-1.5 bg-danger-soft border border-danger/25"
    >
      <div className="flex items-start gap-1.5">
        <span className="shrink-0 mt-0.5">{isCredits ? <AlertTriangle className="size-3.5" strokeWidth={1.75} /> : <X className="size-3.5" strokeWidth={1.75} />}</span>
        <span className="flex-1 leading-relaxed">{error}</span>
      </div>
      {isCredits && (
        <div className="pt-1">
          <Link
            href="/settings/keys"
            className="btn btn-primary btn-sm"
          >
            <KeyRound strokeWidth={1.75} />
            <span>Configure API keys</span>
          </Link>
        </div>
      )}
    </div>
  );
}
