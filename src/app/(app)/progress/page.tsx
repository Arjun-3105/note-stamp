'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@clerk/nextjs';
import { ArrowRight, BookOpen, ChevronRight, Folder, Layers, Lightbulb, Plus, Target } from 'lucide-react';
import { Workspace } from '@/lib/db/workspaces';

interface ProgressData {
  completedChunks: number;
  totalChunks: number;
  completedPages: number;
  totalPages: number;
  completedTopics: number;
  totalTopics: number;
  completionRate: number;
  sourcesCount: number;
}

export default function ProgressPage() {
  const { userId } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [overallStats, setOverallStats] = useState<ProgressData>({
    completedChunks: 0,
    totalChunks: 0,
    completedPages: 0,
    totalPages: 0,
    completedTopics: 0,
    totalTopics: 0,
    completionRate: 0,
    sourcesCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;

    async function loadProgressData() {
      try {
        const [wsRes, progRes] = await Promise.all([
          fetch('/api/workspaces'),
          fetch('/api/progress'),
        ]);

        if (wsRes.ok) {
          const wsData = await wsRes.json();
          setWorkspaces(wsData.workspaces || []);
        }

        if (progRes.ok) {
          const progData = await progRes.json();
          const stats = progData.stats || progData;
          setOverallStats({
            completedChunks: stats.doneChunks || 0,
            totalChunks: stats.totalChunks || 0,
            completedPages: stats.donePages || 0,
            totalPages: stats.totalPages || 0,
            completedTopics: stats.doneTopics || 0,
            totalTopics: stats.totalTopics || 0,
            completionRate: stats.totalChunks > 0 ? Math.round((stats.doneChunks / stats.totalChunks) * 100) : 0,
            sourcesCount: progData.sourcesCount || 0,
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load progress data');
      } finally {
        setLoading(false);
      }
    }

    loadProgressData();
  }, [userId]);

  return (
    <div className="page text-fg">
      <div className="space-y-8">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-fg-3 mb-2">
              <Link href="/dashboard" className="hover:text-fg-2 transition-colors">
                Dashboard
              </Link>
              <ChevronRight className="size-3" strokeWidth={1.75} />
              <span className="text-fg-2">Progress</span>
            </div>
            <h1 className="text-[22px] font-semibold text-fg tracking-tight">
              Learning Progress &amp; Analytics
            </h1>
            <p className="text-fg-2 text-sm mt-1">
              Track your topic completions, study milestones, and workspace retention.
            </p>
          </div>
          <Link
            href="/workspace"
            className="btn btn-secondary shrink-0"
          >
            Go to My Workspaces
            <ArrowRight strokeWidth={1.75} />
          </Link>
        </div>

        {error && (
          <div className="px-4 py-3 rounded-md bg-danger-soft border border-danger/25 text-danger text-sm">
            {error}
          </div>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="card flex flex-col justify-between">
            <div className="flex items-center justify-between text-fg-3 text-xs font-medium">
              <span>Overall completion</span>
              <Target className="size-4" strokeWidth={1.75} />
            </div>
            <div className="my-3">
              <span className="stat-value">{overallStats.completionRate}%</span>
              <span className="text-xs text-fg-3 ml-2">completed</span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.min(100, Math.max(0, overallStats.completionRate))}%` }}
              />
            </div>
          </div>

          <div className="card flex flex-col justify-between">
            <div className="flex items-center justify-between text-fg-3 text-xs font-medium">
              <span>Chunks mastered</span>
              <Layers className="size-4" strokeWidth={1.75} />
            </div>
            <div className="my-3">
              <span className="stat-value">{overallStats.completedChunks}</span>
              <span className="text-xs text-fg-3 ml-1 tabular-nums">/ {overallStats.totalChunks || overallStats.completedChunks} chunks</span>
            </div>
            <p className="text-xs text-fg-3">Atomic learning chunks processed</p>
          </div>

          <div className="card flex flex-col justify-between">
            <div className="flex items-center justify-between text-fg-3 text-xs font-medium">
              <span>Topics &amp; concepts</span>
              <Lightbulb className="size-4" strokeWidth={1.75} />
            </div>
            <div className="my-3">
              <span className="stat-value">{overallStats.completedTopics}</span>
              <span className="text-xs text-fg-3 ml-1">topics finished</span>
            </div>
            <p className="text-xs text-fg-3">Mastery checkpoint verified</p>
          </div>

          <div className="card flex flex-col justify-between">
            <div className="flex items-center justify-between text-fg-3 text-xs font-medium">
              <span>Active workspaces</span>
              <Folder className="size-4" strokeWidth={1.75} />
            </div>
            <div className="my-3">
              <span className="stat-value">{workspaces.length}</span>
              <span className="text-xs text-fg-3 ml-1">subjects enrolled</span>
            </div>
            <p className="text-xs text-fg-3">Multi-source knowledge bases</p>
          </div>
        </div>

        {/* Workspaces Progress Breakdown */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-fg">Workspace Progress Breakdown</h2>
            <span className="chip tabular-nums">
              {workspaces.length} Workspaces
            </span>
          </div>

          {loading ? (
            <div className="rounded-lg border border-line bg-surface divide-y divide-line">
              {[0, 1, 2].map((i) => (
                <div key={i} className="px-4 py-3.5 space-y-2">
                  <div className="skeleton h-3.5 w-1/3" />
                  <div className="skeleton h-3 w-1/2" />
                </div>
              ))}
            </div>
          ) : workspaces.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon">
                <BookOpen className="size-4" strokeWidth={1.75} />
              </div>
              <p className="text-sm font-semibold text-fg">No active workspaces found</p>
              <p className="text-sm text-fg-2 max-w-sm mx-auto">
                Create a workspace and upload a PDF or YouTube video to start tracking your learning progress.
              </p>
              <Link
                href="/import"
                className="btn btn-primary mt-3"
              >
                <Plus strokeWidth={1.75} />
                Import New Source
              </Link>
            </div>
          ) : (
            <div className="rounded-lg border border-line bg-surface divide-y divide-line overflow-hidden">
              {workspaces.map((ws) => (
                <div
                  key={ws.$id}
                  className="flex items-center gap-4 px-4 py-3.5 hover:bg-hover transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <h3 className="text-sm font-medium text-fg truncate">
                      {ws.title}
                    </h3>
                    {ws.description && (
                      <p className="text-xs text-fg-3 line-clamp-1 mt-0.5">{ws.description}</p>
                    )}
                    <div className="mt-1 flex items-center gap-2 text-xs text-fg-3">
                      <span className="tabular-nums">Created: {new Date(ws.createdAt).toLocaleDateString()}</span>
                      <span>·</span>
                      <span className="text-success">Active</span>
                    </div>
                  </div>
                  <Link
                    href={`/workspace/${ws.$id}`}
                    className="btn btn-ghost btn-sm shrink-0"
                  >
                    Open
                    <ArrowRight strokeWidth={1.75} />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
