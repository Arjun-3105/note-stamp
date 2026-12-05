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
import { ArrowUpRight, CircleCheck, Loader2 } from 'lucide-react';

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
  { value: 1, label: 'Again', cls: 'bg-danger' },
  { value: 2, label: 'Hard', cls: 'bg-warn' },
  { value: 3, label: 'Good', cls: 'bg-success' },
  { value: 4, label: 'Easy', cls: 'bg-accent' },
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
          <mark key={i} className="bg-accent-soft text-fg rounded-sm px-1">{part.slice(2, -2)}</mark>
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
        <span className="spinner" />
        <span className="text-sm text-fg-3">Loading your review queue…</span>
      </div>
    );
  }

  if (!current) {
    return (
      <div className="empty-state">
        <div className="empty-state-icon"><CircleCheck className="size-4" strokeWidth={1.75} /></div>
        <p className="text-sm font-semibold text-fg">{reviewed > 0 ? `Session done — ${reviewed} reviews` : 'Nothing due right now'}</p>
        <p className="text-sm text-fg-2 max-w-sm">Cards come back when you are about to forget them. Check again later, or generate more cards.</p>
        {error && <p className="text-xs text-danger">{error}</p>}
        <button onClick={load} className="btn btn-secondary btn-sm mt-2">Refresh</button>
      </div>
    );
  }

  const cloze = isCloze(current.front);
  const front = cloze ? renderClozeFront(current.front) : current.front;
  const ref = sourceRefLabel(current);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center gap-4 text-xs text-fg-3 tabular-nums">
          <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-accent" /><span className="text-fg-2">{counts.fresh}</span> new</span>
          <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-danger" /><span className="text-fg-2">{counts.learning}</span> learning</span>
          <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-success" /><span className="text-fg-2">{counts.review}</span> review</span>
          <span className="ml-auto"><span className="text-fg-2">{reviewed}</span> / {reviewed + queue.length} this session</span>
        </div>
        <div className="progress-track">
          <div className="progress-fill" style={{ width: `${Math.round((reviewed / Math.max(1, reviewed + queue.length)) * 100)}%` }} />
        </div>
      </div>

      <div
        onClick={() => !editing && setFlipped(f => !f)}
        className="relative bg-surface rounded-lg border border-line p-8 min-h-[260px] cursor-pointer select-none transition-colors duration-150 hover:border-line-strong"
      >
        <div className="absolute top-3 right-3 flex items-center gap-1.5">
          <span className="chip">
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
                className="chip chip-accent gap-1 max-w-[220px] transition-colors hover:text-fg"
                title="Open this passage in the source"
              >
                <ArrowUpRight className="size-3 shrink-0" strokeWidth={1.75} /><span className="truncate">{ref}</span>
              </button>
            ) : (
              <span className="chip max-w-[220px] truncate">{ref}</span>
            )
          )}
        </div>

        {editing ? (
          <div className="pt-6 space-y-2" onClick={e => e.stopPropagation()}>
            <label className="label block">Front</label>
            <textarea value={editing.front} onChange={e => setEditing({ ...editing, front: e.target.value })} rows={3} className="input w-full h-auto py-2 text-sm" />
            <label className="label block">Back</label>
            <textarea value={editing.back} onChange={e => setEditing({ ...editing, back: e.target.value })} rows={3} className="input w-full h-auto py-2 text-sm" />
            <div className="flex gap-2">
              <button disabled={busy} onClick={() => patchCard({ front: editing.front, back: editing.back })} className="btn btn-primary btn-sm">Save</button>
              <button onClick={() => setEditing(null)} className="btn btn-ghost btn-sm">Cancel</button>
            </div>
          </div>
        ) : (
          <div className="pt-6">
            <p className="text-xs font-medium text-fg-3 mb-3">{cloze ? 'Fill in the blank' : 'Question'}</p>
            <p className="text-lg font-medium text-fg leading-snug whitespace-pre-wrap">{front}</p>
            {flipped ? (
              <div className="mt-6 pt-5 border-t border-line">
                <p className="text-xs font-medium text-fg-3 mb-3">Answer</p>
                {cloze ? (
                  <p className="text-[15px] text-fg leading-relaxed whitespace-pre-wrap"><Emphasised text={renderClozeBack(current.front)} /></p>
                ) : null}
                {current.back && <p className={`text-[15px] text-fg leading-relaxed whitespace-pre-wrap ${cloze ? 'mt-2 text-[13px] text-fg-2' : ''}`}>{current.back}</p>}
                {current.extra?.explanation && current.extra.explanation !== current.back && (
                  <p className="text-xs text-fg-2 mt-3">{current.extra.explanation}</p>
                )}
              </div>
            ) : (
              <p className="text-xs text-fg-3 mt-8">Press <kbd className="kbd">Space</kbd> or click to reveal</p>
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
              className="btn btn-secondary h-auto py-2 flex-col gap-0.5"
            >
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg"><span className={`size-1.5 rounded-full ${r.cls}`} />{r.label}</span>
              <span className="block text-[11px] font-normal text-fg-3 tabular-nums">
                {current.previews ? formatInterval(current.previews[String(r.value) as '1'] ?? 0) : ''} · {r.value}
              </span>
            </button>
          ))}
        </div>
      ) : (
        !editing && (
          <button onClick={() => setFlipped(true)} className="btn btn-primary btn-lg w-full">
            Show answer <kbd className="kbd">Space</kbd>
          </button>
        )
      )}

      <div className="flex items-center gap-1 text-xs">
        <button disabled={busy || !!editing} onClick={() => setEditing({ front: current.front, back: current.back })} className="btn btn-ghost btn-sm">Edit card</button>
        <button disabled={busy} onClick={() => patchCard({ suspended: true })} className="btn btn-ghost btn-sm">Suspend</button>
        <span className="ml-auto flex items-center gap-1.5 text-fg-3"><kbd className="kbd">1</kbd>–<kbd className="kbd">4</kbd> to grade</span>
      </div>
      {error && <div className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{error}</div>}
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

  if (loading) return <div className="flex items-center justify-center gap-2 py-6 text-sm text-fg-3"><span className="spinner" />Loading cards…</div>;
  if (error) return <p className="text-xs text-danger">{error}</p>;
  if (cards.length === 0) return <div className="empty-state"><p className="text-sm text-fg-2">No cards yet. Generate a deck first.</p></div>;

  return (
    <div className="bg-surface rounded-lg border border-line p-2">
      <div className="space-y-0.5 max-h-[420px] overflow-y-auto">
        {cards.map(c => (
          <div key={c.id} className={`px-3 py-2 rounded-sm flex items-center gap-3 text-sm transition-colors ${c.suspended ? 'opacity-60' : ''} hover:bg-hover`}>
            <span className="w-16 shrink-0 text-xs text-fg-3">{STATE_LABEL[c.state]}</span>
            <span className="flex-1 truncate text-fg" title={c.front}>{isCloze(c.front) ? renderClozeFront(c.front) : c.front}</span>
            <span className="shrink-0 text-xs text-fg-3 tabular-nums">{c.state === 0 ? 'new' : `due ${new Date(c.due).toLocaleDateString()}`}</span>
            <button onClick={() => toggleSuspend(c)} className="btn btn-ghost btn-sm shrink-0">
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
      <div className="bg-surface rounded-lg border border-line p-3 flex flex-wrap items-center gap-3">
        <div className="tabs">
          {(['review', 'browse'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)} className={`tab capitalize ${tab === t ? 'active' : ''}`}>{t}</button>
          ))}
        </div>
        {summary && (
          <span className="text-xs text-fg-3 tabular-nums">
            <span className="font-medium text-fg">{summary.dueNow}</span> due · <span className="font-medium text-fg">{summary.newAvailableToday}</span> new today · {summary.total} cards
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="tabs">
            <button onClick={() => setScope('entire')} className={`tab ${scope === 'entire' ? 'active' : ''}`}>Whole source</button>
            <button onClick={() => setScope('chunk')} className={`tab ${scope === 'chunk' ? 'active' : ''}`}>One passage</button>
          </div>
          {scope === 'chunk' && (
            <input
              type="number"
              min={1}
              max={chunksCount ?? undefined}
              value={chunkIndex + 1}
              onChange={e => setChunkIndex(Math.max(0, (parseInt(e.target.value) || 1) - 1))}
              className="input w-16 h-8 px-2 text-xs tabular-nums"
              title="Passage number"
            />
          )}
          <label className="flex items-center gap-1.5 text-xs text-fg-2 cursor-pointer">
            <input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} /> Use my notes
          </label>
          <button onClick={generate} disabled={generating} className="btn btn-secondary">
            {generating && <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />}
            {generating ? 'Generating & fact-checking…' : 'Generate cards'}
          </button>
        </div>
      </div>

      {notice && <div className="text-xs text-success bg-success-soft border border-success/25 rounded-sm px-3 py-2">{notice}</div>}
      {error && <div className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{error}</div>}

      {tab === 'review' ? (
        <ReviewSession scope={{ sourceId }} onJumpToSource={onJumpToSource} reloadSignal={reloadSignal} onChanged={loadSummary} />
      ) : (
        <BrowseCards sourceId={sourceId} reloadSignal={reloadSignal} onChanged={loadSummary} />
      )}
    </div>
  );
}
