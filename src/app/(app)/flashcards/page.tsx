'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@clerk/nextjs';
import { FlashcardsView, ReviewSession } from '@/components/learn/FlashcardsView';
import { ArrowUpRight, Layers, Plus } from 'lucide-react';

interface Deck {
  sourceId: string;
  sourceTitle: string;
  sourceType: string;
  workspaceId: string;
  workspaceTitle: string | null;
  cardCount: number;
  dueCount: number;
  newCount: number;
}

interface Stats {
  total: number;
  dueToday: number;
  dueNow: number;
  newAvailableToday: number;
  reviewedToday: number;
  retention30d: number | null;
  streak: number;
  forecast: Array<{ date: string; count: number }>;
  heatmap: Array<{ date: string; count: number }>;
}

function heatColor(count: number): string {
  if (count === 0) return 'rgb(255 255 255 / 0.05)';
  if (count < 10) return 'rgb(124 92 255 / 0.25)';
  if (count < 30) return 'rgb(124 92 255 / 0.45)';
  if (count < 60) return 'rgb(124 92 255 / 0.7)';
  return 'var(--color-accent)';
}

export default function FlashcardsPage() {
  const { userId } = useAuth();
  const [decks, setDecks] = useState<Deck[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<'due' | string>('due');

  const load = useCallback(async () => {
    try {
      const tz = new Date().getTimezoneOffset();
      const [decksRes, statsRes] = await Promise.all([fetch('/api/review/decks'), fetch(`/api/review/stats?tz=${tz}&days=84`)]);
      const decksData = await decksRes.json();
      const statsData = await statsRes.json();
      if (!decksRes.ok) throw new Error(decksData.error || 'Failed to load decks');
      setDecks(decksData.decks || []);
      if (statsRes.ok) setStats(statsData.stats);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load decks');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (userId) load();
  }, [userId, load]);

  const activeDeck = decks.find(d => d.sourceId === active);
  const maxForecast = Math.max(1, ...(stats?.forecast.map(f => f.count) ?? [1]));

  return (
    <div className="min-h-screen bg-canvas p-6 lg:p-10 text-fg">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-fg-3 mb-2">
              <Link href="/dashboard" className="hover:text-fg transition-colors">Dashboard</Link>
              <span>/</span>
              <span className="text-fg-2">Flashcards</span>
            </div>
            <h1 className="text-[22px] font-semibold text-fg tracking-tight">Spaced repetition</h1>
            <p className="text-fg-2 text-sm mt-1">
              Source-grounded cards scheduled with FSRS, so you review each one just before you would forget it.
            </p>
          </div>
          <Link href="/import" className="btn btn-secondary shrink-0">
            <Plus className="size-4" strokeWidth={1.75} />
            Add source
          </Link>
        </div>

        {stats && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              { label: 'Due today', value: stats.dueToday },
              { label: 'New available', value: stats.newAvailableToday },
              { label: 'Reviewed today', value: stats.reviewedToday },
              { label: 'Day streak', value: stats.streak },
              { label: '30-day retention', value: stats.retention30d === null ? '—' : `${stats.retention30d}%` },
            ].map(s => (
              <div key={s.label} className="bg-surface rounded-lg border border-line px-4 py-3">
                <p className="text-xs text-fg-3">{s.label}</p>
                <p className="stat-value mt-1">{s.value}</p>
              </div>
            ))}
          </div>
        )}

        {stats && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="bg-surface rounded-lg border border-line p-4">
              <p className="text-sm font-semibold text-fg mb-4">Next 7 days</p>
              <div className="flex items-end gap-2 h-24">
                {stats.forecast.map(f => (
                  <div key={f.date} className="flex-1 flex flex-col items-center gap-1" title={`${f.date}: ${f.count} reviews`}>
                    <span className="text-[11px] text-fg-2 tabular-nums">{f.count}</span>
                    <div className="w-full rounded-t-sm bg-accent/70" style={{ height: `${Math.max(3, (f.count / maxForecast) * 64)}px` }} />
                    <span className="text-[10px] text-fg-3">{new Date(`${f.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="lg:col-span-2 bg-surface rounded-lg border border-line p-4">
              <p className="text-sm font-semibold text-fg mb-4">Review activity <span className="font-normal text-fg-3">· 12 weeks</span></p>
              <div className="grid grid-flow-col grid-rows-7 gap-1 w-fit">
                {stats.heatmap.map(h => (
                  <div key={h.date} className="w-3.5 h-3.5 rounded-[3px]" style={{ background: heatColor(h.count) }} title={`${h.date}: ${h.count} reviews`} />
                ))}
              </div>
            </div>
          </div>
        )}

        {error && <div className="text-sm text-danger bg-danger-soft border border-danger/25 rounded-md px-3 py-2">{error}</div>}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-fg-3 text-sm"><span className="spinner" />Loading your decks…</div>
        ) : decks.length === 0 ? (
          <div className="empty-state py-16">
            <div className="empty-state-icon"><Layers className="size-4" strokeWidth={1.75} /></div>
            <p className="text-fg font-semibold text-base">No sources yet</p>
            <p className="text-fg-2 text-sm max-w-sm mx-auto">Add a YouTube video, PDF, article or notes, then generate cards from it.</p>
            <Link href="/import" className="btn btn-primary mt-2">
              <Plus className="size-4" strokeWidth={1.75} />
              Add source
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
            <div className="space-y-2 lg:col-span-1 bg-surface p-2 rounded-lg border border-line self-start">
              <button
                onClick={() => setActive('due')}
                className={`w-full text-left px-3 py-2.5 rounded-md text-sm font-medium flex items-center justify-between transition-colors ${active === 'due' ? 'bg-accent-soft text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg'}`}
              >
                <span>Review all due</span>
                <span className={`chip tabular-nums ${active === 'due' ? 'chip-accent' : ''}`}>
                  {decks.reduce((n, d) => n + d.dueCount, 0)} due
                </span>
              </button>
              <h3 className="text-xs font-medium text-fg-3 px-3 pt-3 pb-1">Decks ({decks.length})</h3>
              <div className="space-y-0.5 max-h-[520px] overflow-y-auto">
                {decks.map(deck => {
                  const isActive = deck.sourceId === active;
                  return (
                    <button
                      key={deck.sourceId}
                      onClick={() => setActive(deck.sourceId)}
                      className={`w-full text-left px-3 py-2.5 rounded-md flex flex-col gap-1 text-sm transition-colors ${isActive ? 'bg-hover text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-fg-3 capitalize">{deck.sourceType}</span>
                        <span className="text-[11px] text-fg-3 tabular-nums">
                          {deck.cardCount === 0 ? 'No cards' : `${deck.dueCount} due · ${deck.newCount} new`}
                        </span>
                      </div>
                      <span className="line-clamp-1 font-medium">{deck.sourceTitle}</span>
                      {deck.workspaceTitle && <span className="text-xs text-fg-3 line-clamp-1">{deck.workspaceTitle}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-3 min-w-0">
              {active === 'due' ? (
                <div className="space-y-4 max-w-2xl mx-auto">
                  <h2 className="text-base font-semibold text-fg tracking-tight">Everything due, across all sources</h2>
                  <ReviewSession scope={{}} onChanged={load} />
                </div>
              ) : activeDeck ? (
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <span className="chip capitalize">{activeDeck.sourceType}</span>
                      <h2 className="text-base font-semibold text-fg tracking-tight mt-2 truncate">{activeDeck.sourceTitle}</h2>
                    </div>
                    <Link href={`/learn/${activeDeck.workspaceId}/${activeDeck.sourceId}`} className="btn btn-ghost btn-sm shrink-0">
                      Open source
                      <ArrowUpRight className="size-4" strokeWidth={1.75} />
                    </Link>
                  </div>
                  <FlashcardsView key={activeDeck.sourceId} sourceId={activeDeck.sourceId} />
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
