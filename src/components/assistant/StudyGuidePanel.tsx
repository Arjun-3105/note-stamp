'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatCitationTime } from '@/lib/citations';
import { ArrowRight, Play, RotateCw } from 'lucide-react';

interface GuideSection {
  title: string;
  summary: string;
  chunkStart: number;
  chunkEnd: number;
  pageStart?: number;
  startSeconds?: number;
}

export interface StudyGuideData {
  overview: string;
  keyTopics: string[];
  keyTerms: Array<{ term: string; definition: string }>;
  sections: GuideSection[];
  suggestedQuestions: string[];
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  estimatedMinutes?: number;
  generatedAt: string;
}

export interface StudyGuideJump {
  timeSeconds?: number;
  page?: number;
  chunkIndex: number;
}

interface StudyGuidePanelProps {
  sourceId: string;
  /** Jump the source viewer to a section. */
  onJump?: (target: StudyGuideJump) => void;
  /** Send a question to the tutor. */
  onAsk?: (question: string) => void;
}

const card = { background: 'var(--color-surface)', border: '1px solid var(--color-line)' } as const;

export function StudyGuidePanel({ sourceId, onJump, onAsk }: StudyGuidePanelProps) {
  const [guide, setGuide] = useState<StudyGuideData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`/api/sources/${sourceId}/guide`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load the study guide.');
      setGuide(data.guide ?? null);
      setPending(Boolean(data.pending) && !data.guide);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the study guide.');
    } finally {
      setLoading(false);
    }
  }, [sourceId]);

  useEffect(() => {
    setLoading(true);
    setGuide(null);
    void load();
  }, [load]);

  // The guide is built in the background right after import; check back.
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(load, 15_000);
    return () => clearTimeout(t);
  }, [pending, load]);

  const regenerate = async () => {
    setRegenerating(true);
    setError(null);
    try {
      const res = await fetch(`/api/sources/${sourceId}/guide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not rebuild the guide.');
      setGuide(data.guide ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not rebuild the guide.');
    } finally {
      setRegenerating(false);
    }
  };

  if (loading || (pending && !guide)) {
    return (
      <div className="rounded-lg p-8 text-center space-y-3 max-w-3xl flex flex-col items-center" style={card}>
        <span className="spinner" />
        <p className="text-sm text-fg-3">
          {pending ? 'Building your study guide. This takes about a minute for long sources.' : 'Loading study guide…'}
        </p>
      </div>
    );
  }

  if (error && !guide) {
    return (
      <div className="rounded-lg p-5 space-y-3 max-w-3xl" style={card}>
        <p className="text-sm text-danger">{error}</p>
        <button
          onClick={() => { setLoading(true); void load(); }}
          className="btn btn-secondary btn-sm"
        >
          Try again
        </button>
      </div>
    );
  }

  if (!guide) {
    return (
      <div className="empty-state max-w-3xl">
        <p className="text-sm text-fg-2">No study guide is available for this source yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl">
      {/* Overview */}
      <section className="rounded-lg p-5 space-y-3" style={card}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-fg">Overview</h3>
          <div className="flex items-center gap-1.5">
            {guide.difficulty && <span className="chip capitalize">{guide.difficulty}</span>}
            {guide.estimatedMinutes ? <span className="chip tabular-nums">~{guide.estimatedMinutes} min</span> : null}
            <button
              onClick={regenerate}
              disabled={regenerating}
              className="btn btn-ghost btn-sm"
              title="Rebuild the study guide"
            >
              {regenerating ? 'Rebuilding…' : <><RotateCw strokeWidth={1.75} />Rebuild</>}
            </button>
          </div>
        </div>
        <p className="text-sm leading-7 text-fg-2">{guide.overview}</p>
        {guide.keyTopics.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {guide.keyTopics.map(t => (
              <span key={t} className="chip">
                {t}
              </span>
            ))}
          </div>
        )}
        {error && <p className="text-xs text-danger">{error}</p>}
      </section>

      {/* Sections */}
      {guide.sections.length > 0 && (
        <section className="rounded-lg overflow-hidden" style={card}>
          <h3 className="text-sm font-semibold text-fg px-5 pt-4 pb-3">Sections</h3>
          <ol className="border-t border-line divide-y divide-line">
            {guide.sections.map((s, i) => {
              const where =
                typeof s.startSeconds === 'number'
                  ? formatCitationTime(s.startSeconds)
                  : s.pageStart
                    ? `p.${s.pageStart}`
                    : `§${s.chunkStart + 1}`;
              return (
                <li key={`${s.chunkStart}-${i}`} className="px-5 py-3 group transition-colors hover:bg-raised">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => onJump?.({ timeSeconds: s.startSeconds, page: s.pageStart, chunkIndex: s.chunkStart })}
                      className="chip chip-accent shrink-0 mt-0.5 tabular-nums transition-colors hover:bg-accent/20"
                      title="Go to this part of the source"
                    >
                      {typeof s.startSeconds === 'number' ? <><Play className="size-2.5" strokeWidth={2} fill="currentColor" />{where}</> : where}
                    </button>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-medium text-fg">{s.title}</p>
                      <p className="text-[13px] leading-6 text-fg-2 mt-0.5">{s.summary}</p>
                    </div>
                    {onAsk && (
                      <button
                        type="button"
                        onClick={() => onAsk(`Teach me the section "${s.title}".`)}
                        className="btn btn-ghost btn-sm shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                      >
                        Teach me <ArrowRight strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* Key terms */}
      {guide.keyTerms.length > 0 && (
        <section className="rounded-lg p-5" style={card}>
          <h3 className="text-sm font-semibold text-fg mb-3">Key terms</h3>
          <dl className="grid sm:grid-cols-2 gap-2">
            {guide.keyTerms.map(k => (
              <div key={k.term} className="rounded-md p-3 bg-raised border border-line">
                <dt className="text-[13px] font-medium text-fg">{k.term}</dt>
                <dd className="text-xs leading-5 text-fg-2 mt-0.5">{k.definition}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* Suggested questions */}
      {guide.suggestedQuestions.length > 0 && onAsk && (
        <section className="rounded-lg p-5" style={card}>
          <h3 className="text-sm font-semibold text-fg mb-3">Ask the tutor</h3>
          <div className="space-y-1.5">
            {guide.suggestedQuestions.map(q => (
              <button
                key={q}
                type="button"
                onClick={() => onAsk(q)}
                className="group w-full text-left text-[13px] px-3 py-2 rounded-md flex items-center gap-2 text-fg-2 bg-raised border border-line hover:bg-hover hover:text-fg transition-colors"
              >
                <span className="flex-1">{q}</span>
                <ArrowRight className="size-3.5 shrink-0 text-fg-3 group-hover:text-fg-2" strokeWidth={1.75} />
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
