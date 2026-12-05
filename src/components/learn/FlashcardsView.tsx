'use client';

/**
 * Spaced-repetition flashcards.
 *
 * - <ReviewSession scope={...}/> runs an Anki-style session over the FSRS
 *   queue (learning → due reviews → new). Grades are Again/Hard/Good/Easy with
 *   real FSRS interval previews; keys: Space/Enter flip, 1-4 grade.
 * - <FlashcardsView sourceId/> wraps it with Browse (edit / suspend) and
 *   Generate (grounded cards for the whole source or one chunk).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isCloze, renderClozeBack, renderClozeFront } from '@/lib/srs/cloze';
import { formatInterval, STATE_LABEL } from '@/lib/srs/format';

export interface SourceJumpTarget {
  sourceId: string;
  chunkIndex?: number;
  pageStart?: number;
  startSeconds?: number;
}

interface ReviewCard {
  id: string;
  sourceId: string;
  front: string;
  back: string;
  extra: { type?: string; concept?: string; explanation?: string; chunkLabel?: string; confidenceScore?: number } | null;
  chunkIndex: number | null;
  pageStart: number | null;
  startSeconds: number | null;
  state: number;
  due: string;
  reps: number;
  lapses: number;
  suspended?: boolean;
  previews?: Record<'1' | '2' | '3' | '4', number>;
}

const RATINGS: Array<{ value: 1 | 2 | 3 | 4; label: string; cls: string }> = [
  { value: 1, label: 'Again', cls: 'bg-[#2a1a1a] border-red-900/40 text-red-400' },
  { value: 2, label: 'Hard', cls: 'bg-[#2a2314] border-amber-900/40 text-amber-400' },
  { value: 3, label: 'Good', cls: 'bg-[#10b981] border-[#10b981] text-white' },
  { value: 4, label: 'Easy', cls: 'bg-[#1a2433] border-sky-900/40 text-sky-400' },
];

/** Requeue a just-graded card in this session if it is due again within this window. */
const LEARN_AHEAD_MS = 20 * 60_000;

function scopeQuery(scope: { sourceId?: string; workspaceId?: string }): string {
  const p = new URLSearchParams();
  if (scope.sourceId) p.set('sourceId', scope.sourceId);
  if (scope.workspaceId) p.set('workspaceId', scope.workspaceId);
  p.set('tz', String(new Date().getTimezoneOffset()));
  return p.toString();
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${h ? String(m).padStart(2, '0') : m}:${String(s % 60).padStart(2, '0')}`;
}

function sourceRefLabel(card: ReviewCard): string | null {
  if (card.extra?.chunkLabel) return card.extra.chunkLabel;
  if (typeof card.startSeconds === 'number') return `Time ${fmtTime(card.startSeconds)}`;
  if (card.pageStart) return `Page ${card.pageStart}`;
  if (typeof card.chunkIndex === 'number') return `Chunk ${card.chunkIndex + 1}`;
  return null;
}

/** Renders **bold** markers produced by renderClozeBack. */
function Emphasised({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? (
          <mark key={i} className="bg-[#7C5CFF]/25 text-white rounded px-1">{part.slice(2, -2)}</mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

/* ─── Review session ──────────────────────────────────────────────── */

export function ReviewSession({
  scope,
  onJumpToSource,
  reloadSignal = 0,
  onChanged,
}: {
  scope: { sourceId?: string; workspaceId?: string };
  onJumpToSource?: (target: SourceJumpTarget) => void;
  reloadSignal?: number;
  onChanged?: () => void;
}) {
  const [queue, setQueue] = useState<ReviewCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [editing, setEditing] = useState<{ front: string; back: string } | null>(null);
  const shownAt = useRef(Date.now());
  const query = scopeQuery(scope);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch(`/api/review/queue?${query}&limit=100`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed to load reviews');
      setQueue(d.cards || []);
      setFlipped(false);
      shownAt.current = Date.now();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load reviews');
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load, reloadSignal]);

  const current = queue[0];
  const counts = useMemo(() => ({
    fresh: queue.filter(c => c.state === 0).length,
    learning: queue.filter(c => c.state === 1 || c.state === 3).length,
    review: queue.filter(c => c.state === 2).length,
  }), [queue]);

  const grade = useCallback(async (rating: 1 | 2 | 3 | 4) => {
    if (!current || busy || !flipped) return;
    setBusy(true);
    setError(null);
    const durationMs = Date.now() - shownAt.current;
    try {
      const r = await fetch('/api/review/grade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId: current.id, rating, durationMs }),
      });
      const d = await r.json();
      if (r.status === 409) {
        await load();
        return;
      }
      if (!r.ok) throw new Error(d.error || 'Could not save the review');
      const updated: ReviewCard = { ...current, ...d.card };
      setReviewed(n => n + 1);
      setQueue(prev => {
        const rest = prev.slice(1);
        const dueIn = new Date(updated.due).getTime() - Date.now();
        // Learning steps come back later in the same session, like Anki.
        return dueIn <= LEARN_AHEAD_MS ? [...rest, updated] : rest;
      });
      setFlipped(false);
      shownAt.current = Date.now();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the review');
    } finally {
      setBusy(false);
    }
  }, [busy, current, flipped, load, onChanged]);

  const patchCard = useCallback(async (body: { suspended?: boolean; front?: string; back?: string }) => {
    if (!current) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/review/cards/${current.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Update failed');
      if (body.suspended) setQueue(prev => prev.slice(1));
      else setQueue(prev => [{ ...prev[0], front: d.card.front, back: d.card.back }, ...prev.slice(1)]);
      setEditing(null);
      setFlipped(false);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed');
    } finally {
      setBusy(false);
    }
  }, [current, onChanged]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setFlipped(f => !f);
      } else if (['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        grade(Number(e.key) as 1 | 2 | 3 | 4);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, grade]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-14 gap-3">
        <span className="w-5 h-5 rounded-full border-2 border-[#252B36] border-t-[#7C5CFF] animate-spin" />
        <span className="text-xs text-[#A2A8B5]">Loading your review queue…</span>
      </div>
    );
  }

  if (!current) {
    return (
      <div className="bg-[#151922] rounded-[20px] border border-[#252B36] p-10 text-center space-y-2">
        <div className="text-2xl">✅</div>
        <p className="text-sm font-bold text-white">{reviewed > 0 ? `Session done — ${reviewed} reviews` : 'Nothing due right now'}</p>
        <p className="text-xs text-[#A2A8B5]">Cards come back when you are about to forget them. Check again later, or generate more cards.</p>
        {error && <p className="text-xs text-red-400">{error}</p>}
        <button onClick={load} className="mt-2 px-4 py-2 rounded-[10px] bg-[#0F1115] border border-[#252B36] text-xs font-bold text-[#A2A8B5] hover:text-white">Refresh</button>
      </div>
    );
  }

  const cloze = isCloze(current.front);
  const front = cloze ? renderClozeFront(current.front) : current.front;
  const ref = sourceRefLabel(current);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 bg-[#151922] rounded-[14px] border border-[#252B36] px-4 py-2.5 text-[11px] font-bold">
        <span className="text-sky-400">{counts.fresh} new</span>
        <span className="text-red-400">{counts.learning} learning</span>
        <span className="text-[#10b981]">{counts.review} review</span>
        <span className="ml-auto text-[#A2A8B5]">{reviewed} done this session</span>
      </div>

      <div
        onClick={() => !editing && setFlipped(f => !f)}
        className="relative bg-[#151922] rounded-[20px] border border-[#252B36] p-6 min-h-[240px] cursor-pointer select-none"
      >
        <div className="absolute top-3 right-3 flex items-center gap-1.5">
          <span className="text-[10px] font-bold px-2 py-1 rounded-full bg-[#0F1115] border border-[#252B36] text-[#A2A8B5]">
            {STATE_LABEL[current.state] ?? 'Card'}{current.lapses ? ` · ${current.lapses} lapses` : ''}
          </span>
          {ref && (
            onJumpToSource ? (
              <button
                onClick={e => {
                  e.stopPropagation();
                  onJumpToSource({
                    sourceId: current.sourceId,
                    chunkIndex: current.chunkIndex ?? undefined,
                    pageStart: current.pageStart ?? undefined,
                    startSeconds: current.startSeconds ?? undefined,
                  });
                }}
                className="text-[10px] font-bold px-2 py-1 rounded-full bg-[#7C5CFF]/15 border border-[#7C5CFF]/30 text-[#b8a6ff] hover:text-white max-w-[220px] truncate"
                title="Open this passage in the source"
              >
                ↗ {ref}
              </button>
            ) : (
              <span className="text-[10px] font-bold px-2 py-1 rounded-full bg-[#0F1115] border border-[#252B36] text-[#A2A8B5] max-w-[220px] truncate">{ref}</span>
            )
          )}
        </div>

        {editing ? (
          <div className="pt-6 space-y-2" onClick={e => e.stopPropagation()}>
            <label className="block text-[10px] font-bold uppercase tracking-widest text-[#7C5CFF]">Front</label>
            <textarea value={editing.front} onChange={e => setEditing({ ...editing, front: e.target.value })} rows={3} className="w-full rounded-[10px] bg-[#0F1115] border border-[#252B36] p-2 text-sm text-white" />
            <label className="block text-[10px] font-bold uppercase tracking-widest text-[#10b981]">Back</label>
            <textarea value={editing.back} onChange={e => setEditing({ ...editing, back: e.target.value })} rows={3} className="w-full rounded-[10px] bg-[#0F1115] border border-[#252B36] p-2 text-sm text-white" />
            <div className="flex gap-2">
              <button disabled={busy} onClick={() => patchCard({ front: editing.front, back: editing.back })} className="px-4 py-1.5 rounded-[10px] bg-[#7C5CFF] text-white text-xs font-bold disabled:opacity-50">Save</button>
              <button onClick={() => setEditing(null)} className="px-4 py-1.5 rounded-[10px] bg-[#0F1115] border border-[#252B36] text-xs font-bold text-[#A2A8B5]">Cancel</button>
            </div>
          </div>
        ) : (
          <div className="pt-6">
            <p className="text-[10px] font-extrabold uppercase tracking-widest text-[#7C5CFF] mb-2">{cloze ? 'Fill in the blank' : 'Question'}</p>
            <p className="text-[18px] font-semibold text-white leading-snug whitespace-pre-wrap">{front}</p>
            {flipped ? (
              <div className="mt-5 pt-4 border-t border-[#252B36]">
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-[#10b981] mb-2">Answer</p>
                {cloze ? (
                  <p className="text-[15px] text-[#E8E8EA] leading-relaxed whitespace-pre-wrap"><Emphasised text={renderClozeBack(current.front)} /></p>
                ) : null}
                {current.back && <p className={`text-[15px] text-[#E8E8EA] leading-relaxed whitespace-pre-wrap ${cloze ? 'mt-2 text-[13px] text-[#A2A8B5]' : ''}`}>{current.back}</p>}
                {current.extra?.explanation && current.extra.explanation !== current.back && (
                  <p className="text-xs text-[#A2A8B5] mt-3">{current.extra.explanation}</p>
                )}
              </div>
            ) : (
              <p className="text-[10px] text-[#555] mt-6">Space or click to reveal</p>
            )}
          </div>
        )}
      </div>

      {flipped && !editing ? (
        <div className="grid grid-cols-4 gap-2">
          {RATINGS.map(r => (
            <button
              key={r.value}
              disabled={busy}
              onClick={() => grade(r.value)}
              className={`py-2.5 rounded-[12px] border text-xs font-bold disabled:opacity-50 ${r.cls}`}
            >
              <span className="block">{r.label}</span>
              <span className="block text-[10px] font-semibold opacity-80">
                {current.previews ? formatInterval(current.previews[String(r.value) as '1'] ?? 0) : ''} · {r.value}
              </span>
            </button>
          ))}
        </div>
      ) : (
        !editing && (
          <button onClick={() => setFlipped(true)} className="w-full py-2.5 rounded-[12px] bg-[#0F1115] border border-[#252B36] text-xs font-bold text-white">
            Show answer (Space)
          </button>
        )
      )}

      <div className="flex items-center gap-2 text-[11px]">
        <button disabled={busy || !!editing} onClick={() => setEditing({ front: current.front, back: current.back })} className="px-3 py-1 rounded-full bg-[#0F1115] border border-[#252B36] text-[#A2A8B5] hover:text-white disabled:opacity-40">Edit card</button>
        <button disabled={busy} onClick={() => patchCard({ suspended: true })} className="px-3 py-1 rounded-full bg-[#0F1115] border border-[#252B36] text-[#A2A8B5] hover:text-white disabled:opacity-40">Suspend</button>
        <span className="ml-auto text-[#555]">1 Again · 2 Hard · 3 Good · 4 Easy</span>
      </div>
      {error && <div className="text-xs text-red-400 bg-red-950/30 border border-red-900 rounded p-2">{error}</div>}
    </div>
  );
}

/* ─── Browse ──────────────────────────────────────────────────────── */

function BrowseCards({ sourceId, reloadSignal, onChanged }: { sourceId: string; reloadSignal: number; onChanged: () => void }) {
  const [cards, setCards] = useState<ReviewCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/review/cards?sourceId=${encodeURIComponent(sourceId)}`);
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed to load cards');
      setCards(d.cards || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load cards');
    } finally {
      setLoading(false);
    }
  }, [sourceId]);

  useEffect(() => { load(); }, [load, reloadSignal]);

  const toggleSuspend = async (card: ReviewCard) => {
    const r = await fetch(`/api/review/cards/${card.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suspended: !card.suspended }),
    });
    if (r.ok) {
      setCards(prev => prev.map(c => (c.id === card.id ? { ...c, suspended: !c.suspended } : c)));
      onChanged();
    }
  };

  if (loading) return <p className="text-xs text-[#A2A8B5] py-6 text-center">Loading cards…</p>;
  if (error) return <p className="text-xs text-red-400">{error}</p>;
  if (cards.length === 0) return <p className="text-xs text-[#A2A8B5] py-6 text-center">No cards yet. Generate a deck first.</p>;

  return (
    <div className="bg-[#151922] rounded-[16px] border border-[#252B36] p-3">
      <div className="space-y-1 max-h-[420px] overflow-y-auto">
        {cards.map(c => (
          <div key={c.id} className={`px-3 py-2 rounded-[8px] flex items-center gap-2 text-xs ${c.suspended ? 'opacity-50' : ''} hover:bg-[#0F1115]`}>
            <span className="w-16 shrink-0 text-[10px] font-bold text-[#A2A8B5]">{STATE_LABEL[c.state]}</span>
            <span className="flex-1 truncate text-[#E8E8EA]" title={c.front}>{isCloze(c.front) ? renderClozeFront(c.front) : c.front}</span>
            <span className="shrink-0 text-[10px] text-[#555]">{c.state === 0 ? 'new' : `due ${new Date(c.due).toLocaleDateString()}`}</span>
            <button onClick={() => toggleSuspend(c)} className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-[#0F1115] border border-[#252B36] text-[#A2A8B5] hover:text-white">
              {c.suspended ? 'Unsuspend' : 'Suspend'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─── Main view ───────────────────────────────────────────────────── */

export function FlashcardsView({
  sourceId,
  onJumpToSource,
}: {
  sourceId: string;
  onJumpToSource?: (target: SourceJumpTarget) => void;
}) {
  const [tab, setTab] = useState<'review' | 'browse'>('review');
  const [scope, setScope] = useState<'entire' | 'chunk'>('entire');
  const [includeNotes, setIncludeNotes] = useState(true);
  const [chunkIndex, setChunkIndex] = useState(0);
  const [chunksCount, setChunksCount] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ total: number; dueNow: number; newAvailableToday: number } | null>(null);
  const [reloadSignal, setReloadSignal] = useState(0);

  const loadSummary = useCallback(async () => {
    try {
      const r = await fetch(`/api/flashcards?sourceId=${encodeURIComponent(sourceId)}`);
      const d = await r.json();
      if (r.ok && d.review) setSummary(d.review);
    } catch {}
  }, [sourceId]);

  useEffect(() => { loadSummary(); }, [loadSummary]);

  useEffect(() => {
    fetch(`/api/sources/${sourceId}/content?chunkLimit=0`)
      .then(r => r.json())
      .then(d => { if (typeof d.totalChunks === 'number') setChunksCount(d.totalChunks); })
      .catch(() => {});
  }, [sourceId]);

  const generate = async () => {
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const r = await fetch('/api/flashcards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceId,
          scope,
          chunkIndex: scope === 'chunk' ? chunkIndex : undefined,
          includeNotes,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed to generate cards');
      setNotice(
        `Added ${d.cards.length} cards${d.dropped ? ` · ${d.dropped} dropped because the source did not support them` : ''}${d.verified === false ? ' · fact-check unavailable, cards unverified' : ''}.`
      );
      setReloadSignal(n => n + 1);
      loadSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to generate cards');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-4">
      <div className="bg-[#151922] rounded-[16px] border border-[#252B36] p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 p-1 rounded-[10px] bg-[#0F1115] border border-[#252B36]">
          {(['review', 'browse'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)} className={`px-3 py-1 text-xs font-bold rounded-[8px] capitalize ${tab === t ? 'bg-[#7C5CFF] text-white' : 'text-[#A2A8B5]'}`}>{t}</button>
          ))}
        </div>
        {summary && (
          <span className="text-[11px] text-[#A2A8B5]">
            <b className="text-white">{summary.dueNow}</b> due · <b className="text-white">{summary.newAvailableToday}</b> new today · {summary.total} cards
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-[10px] bg-[#0F1115] border border-[#252B36]">
            <button onClick={() => setScope('entire')} className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] ${scope === 'entire' ? 'bg-[#252B36] text-white' : 'text-[#A2A8B5]'}`}>Whole source</button>
            <button onClick={() => setScope('chunk')} className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] ${scope === 'chunk' ? 'bg-[#252B36] text-white' : 'text-[#A2A8B5]'}`}>One passage</button>
          </div>
          {scope === 'chunk' && (
            <input
              type="number"
              min={1}
              max={chunksCount ?? undefined}
              value={chunkIndex + 1}
              onChange={e => setChunkIndex(Math.max(0, (parseInt(e.target.value) || 1) - 1))}
              className="w-16 px-2 py-1 rounded bg-[#0F1115] border border-[#252B36] text-xs text-white"
              title="Passage number"
            />
          )}
          <label className="flex items-center gap-1.5 text-[11px] text-[#A2A8B5] cursor-pointer">
            <input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} /> Use my notes
          </label>
          <button onClick={generate} disabled={generating} className="px-4 py-2 rounded-[10px] bg-[#7C5CFF] text-white text-xs font-bold hover:bg-[#6b4fe0] disabled:opacity-50 flex items-center gap-2">
            {generating && <span className="w-3 h-3 rounded-full border-2 border-white/30 border-t-white animate-spin" />}
            {generating ? 'Generating & fact-checking…' : 'Generate cards'}
          </button>
        </div>
      </div>

      {notice && <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded p-2">{notice}</div>}
      {error && <div className="text-xs text-red-400 bg-red-950/30 border border-red-900 rounded p-2">{error}</div>}

      {tab === 'review' ? (
        <ReviewSession scope={{ sourceId }} onJumpToSource={onJumpToSource} reloadSignal={reloadSignal} onChanged={loadSummary} />
      ) : (
        <BrowseCards sourceId={sourceId} reloadSignal={reloadSignal} onChanged={loadSummary} />
      )}
    </div>
  );
}
