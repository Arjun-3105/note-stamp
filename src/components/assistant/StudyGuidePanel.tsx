'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatCitationTime } from '@/lib/citations';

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

const card = { background: '#151922', border: '1px solid #252B36' } as const;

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
      <div className="rounded-[20px] p-8 text-center space-y-3 max-w-3xl" style={card}>
        <div className="mx-auto w-6 h-6 rounded-full border-2 border-[#7C5CFF] border-t-transparent animate-spin" />
        <p className="text-sm text-[#A2A8B5]">
          {pending ? 'Building your study guide. This takes about a minute for long sources.' : 'Loading study guide…'}
        </p>
      </div>
    );
  }

  if (error && !guide) {
    return (
      <div className="rounded-[20px] p-6 space-y-3 max-w-3xl" style={card}>
        <p className="text-sm text-red-300">{error}</p>
        <button
          onClick={() => { setLoading(true); void load(); }}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#7C5CFF] hover:bg-[#6c4fe0]"
        >
          Try again
        </button>
      </div>
    );
  }

  if (!guide) {
    return (
      <div className="rounded-[20px] p-6 max-w-3xl" style={card}>
        <p className="text-sm text-[#A2A8B5]">No study guide is available for this source yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl">
      {/* Overview */}
      <section className="rounded-[20px] p-5 space-y-3" style={card}>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#7C5CFF]">Overview</p>
          <div className="flex items-center gap-2 text-[11px] text-[#A2A8B5]">
            {guide.difficulty && <span className="px-2 py-0.5 rounded-full bg-[#252B36] capitalize">{guide.difficulty}</span>}
            {guide.estimatedMinutes ? <span className="px-2 py-0.5 rounded-full bg-[#252B36]">~{guide.estimatedMinutes} min</span> : null}
            <button
              onClick={regenerate}
              disabled={regenerating}
              className="px-2 py-0.5 rounded-full border border-[#343B47] hover:border-[#7C5CFF]/50 disabled:opacity-40"
              title="Rebuild the study guide"
            >
              {regenerating ? 'Rebuilding…' : '↻ Rebuild'}
            </button>
          </div>
        </div>
        <p className="text-[14px] leading-7 text-[#D8DBE3]">{guide.overview}</p>
        {guide.keyTopics.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {guide.keyTopics.map(t => (
              <span key={t} className="text-[11px] px-2.5 py-1 rounded-full text-[#C5C9D3]" style={{ background: '#0F1115', border: '1px solid #252B36' }}>
                {t}
              </span>
            ))}
          </div>
        )}
        {error && <p className="text-xs text-red-300">{error}</p>}
      </section>

      {/* Sections */}
      {guide.sections.length > 0 && (
        <section className="rounded-[20px] p-5 space-y-2" style={card}>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#7C5CFF] mb-1">Sections</p>
          <ol className="space-y-2">
            {guide.sections.map((s, i) => {
              const where =
                typeof s.startSeconds === 'number'
                  ? formatCitationTime(s.startSeconds)
                  : s.pageStart
                    ? `p.${s.pageStart}`
                    : `§${s.chunkStart + 1}`;
              return (
                <li key={`${s.chunkStart}-${i}`} className="rounded-xl p-3 group" style={{ background: '#0F1115', border: '1px solid #252B36' }}>
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => onJump?.({ timeSeconds: s.startSeconds, page: s.pageStart, chunkIndex: s.chunkStart })}
                      className="shrink-0 text-[11px] font-bold px-2 py-0.5 rounded-md mt-0.5 hover:opacity-80"
                      style={{ color: '#52ebcf', background: 'rgba(82,235,207,0.08)' }}
                      title="Go to this part of the source"
                    >
                      {typeof s.startSeconds === 'number' ? `▶ ${where}` : where}
                    </button>
                    <div className="flex-1 min-w-0">
                      <p className="text-[13px] font-semibold text-[#F5F6F8]">{s.title}</p>
                      <p className="text-[12.5px] leading-6 text-[#A2A8B5] mt-0.5">{s.summary}</p>
                    </div>
                    {onAsk && (
                      <button
                        type="button"
                        onClick={() => onAsk(`Teach me the section "${s.title}".`)}
                        className="shrink-0 text-[11px] font-semibold text-[#7C5CFF] opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        Teach me →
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
        <section className="rounded-[20px] p-5" style={card}>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#7C5CFF] mb-3">Key terms</p>
          <dl className="grid sm:grid-cols-2 gap-2.5">
            {guide.keyTerms.map(k => (
              <div key={k.term} className="rounded-xl p-3" style={{ background: '#0F1115', border: '1px solid #252B36' }}>
                <dt className="text-[13px] font-semibold text-[#F5F6F8]">{k.term}</dt>
                <dd className="text-[12px] leading-5 text-[#A2A8B5] mt-0.5">{k.definition}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* Suggested questions */}
      {guide.suggestedQuestions.length > 0 && onAsk && (
        <section className="rounded-[20px] p-5" style={card}>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#7C5CFF] mb-3">Ask the tutor</p>
          <div className="space-y-1.5">
            {guide.suggestedQuestions.map(q => (
              <button
                key={q}
                type="button"
                onClick={() => onAsk(q)}
                className="w-full text-left text-[13px] px-3 py-2 rounded-xl text-[#C5C9D3] hover:bg-[#7C5CFF14] transition-colors"
                style={{ background: '#0F1115', border: '1px solid #252B36' }}
              >
                {q}
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
