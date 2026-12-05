'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@clerk/nextjs';
import { FlashcardsView, ReviewSession } from '@/components/learn/FlashcardsView';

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
  if (count === 0) return '#f3f4f6';
  if (count < 10) return '#c7d2fe';
  if (count < 30) return '#818cf8';
  if (count < 60) return '#6366f1';
  return '#4338ca';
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
    <div className="min-h-screen bg-[#fafafa] p-6 lg:p-10 font-sans text-gray-900">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-200 pb-6">
          <div>
            <div className="flex items-center gap-2 text-sm text-gray-500 mb-1">
              <Link href="/dashboard" className="hover:text-indigo-600 transition-colors">Dashboard</Link>
              <span>/</span>
              <span className="font-semibold text-gray-800">Flashcards</span>
            </div>
            <h1 className="text-3xl font-extrabold text-gray-900 tracking-tight">Spaced repetition</h1>
            <p className="text-gray-600 text-sm mt-1">
              Source-grounded cards scheduled with FSRS, so you review each one just before you would forget it.
            </p>
          </div>
          <Link href="/import" className="inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-sm shrink-0">
            + Add source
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
              <div key={s.label} className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
                <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400">{s.label}</p>
                <p className="text-2xl font-extrabold text-gray-900 mt-1">{s.value}</p>
              </div>
            ))}
          </div>
        )}

        {stats && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
              <p className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-3">Next 7 days</p>
              <div className="flex items-end gap-2 h-24">
                {stats.forecast.map(f => (
                  <div key={f.date} className="flex-1 flex flex-col items-center gap-1" title={`${f.date}: ${f.count} reviews`}>
                    <span className="text-[10px] font-bold text-gray-600">{f.count}</span>
                    <div className="w-full rounded-t bg-indigo-500" style={{ height: `${Math.max(3, (f.count / maxForecast) * 64)}px` }} />
                    <span className="text-[9px] text-gray-400">{new Date(`${f.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="lg:col-span-2 bg-white rounded-2xl border border-gray-100 p-4 shadow-sm">
              <p className="text-xs font-extrabold text-gray-500 uppercase tracking-wider mb-3">Review activity (12 weeks)</p>
              <div className="grid grid-flow-col grid-rows-7 gap-1 w-fit">
                {stats.heatmap.map(h => (
                  <div key={h.date} className="w-3.5 h-3.5 rounded-sm" style={{ background: heatColor(h.count) }} title={`${h.date}: ${h.count} reviews`} />
                ))}
              </div>
            </div>
          </div>
        )}

        {error && <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-xl p-3">{error}</div>}

        {loading ? (
          <div className="py-16 text-center text-gray-500 text-sm">Loading your decks…</div>
        ) : decks.length === 0 ? (
          <div className="py-16 text-center border-2 border-dashed border-gray-200 rounded-2xl space-y-3">
            <span className="text-4xl block">🎴</span>
            <p className="text-gray-800 font-bold text-lg">No sources yet</p>
            <p className="text-gray-500 text-xs max-w-sm mx-auto">Add a YouTube video, PDF, article or notes, then generate cards from it.</p>
            <Link href="/import" className="inline-block mt-2 px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700">
              + Add source
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
            <div className="space-y-3 lg:col-span-1 bg-white p-4 rounded-2xl border border-gray-100 shadow-sm">
              <button
                onClick={() => setActive('due')}
                className={`w-full text-left p-3 rounded-xl text-xs font-bold flex items-center justify-between ${active === 'due' ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-700 hover:bg-indigo-100'}`}
              >
                <span>Review all due</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] ${active === 'due' ? 'bg-white/20' : 'bg-white'}`}>
                  {decks.reduce((n, d) => n + d.dueCount, 0)} due
                </span>
              </button>
              <h3 className="text-xs font-extrabold text-gray-400 uppercase tracking-wider px-2 pt-2">Decks ({decks.length})</h3>
              <div className="space-y-1 max-h-[520px] overflow-y-auto pr-1">
                {decks.map(deck => {
                  const isActive = deck.sourceId === active;
                  return (
                    <button
                      key={deck.sourceId}
                      onClick={() => setActive(deck.sourceId)}
                      className={`w-full text-left p-3 rounded-xl flex flex-col gap-1 text-xs font-semibold ${isActive ? 'bg-indigo-600 text-white shadow-sm' : 'bg-gray-50 text-gray-700 hover:bg-gray-100'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="uppercase text-[9px] font-bold tracking-wider opacity-80">{deck.sourceType}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-extrabold ${isActive ? 'bg-white/20 text-white' : 'bg-indigo-50 text-indigo-600'}`}>
                          {deck.cardCount === 0 ? 'No cards' : `${deck.dueCount} due · ${deck.newCount} new`}
                        </span>
                      </div>
                      <span className="line-clamp-1 font-bold">{deck.sourceTitle}</span>
                      {deck.workspaceTitle && <span className="text-[10px] opacity-70 line-clamp-1">{deck.workspaceTitle}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-3 bg-[#0F1115] rounded-2xl border border-gray-100 p-6 shadow-sm">
              {active === 'due' ? (
                <div className="space-y-4 max-w-3xl">
                  <h2 className="text-lg font-bold text-white">Everything due, across all sources</h2>
                  <ReviewSession scope={{}} onChanged={load} />
                </div>
              ) : activeDeck ? (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-[10px] font-bold text-[#b8a6ff] bg-[#7C5CFF]/15 px-2.5 py-1 rounded-full uppercase">{activeDeck.sourceType}</span>
                      <h2 className="text-lg font-bold text-white mt-2">{activeDeck.sourceTitle}</h2>
                    </div>
                    <Link href={`/learn/${activeDeck.workspaceId}/${activeDeck.sourceId}`} className="text-xs font-bold text-[#b8a6ff] hover:underline">
                      Open source ↗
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
