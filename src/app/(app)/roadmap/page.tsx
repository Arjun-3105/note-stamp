'use client';

import React, { useEffect, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import { ArrowLeft, Award, BookOpen, Brain, CircleCheck, Folder, Map as MapIcon, NotebookPen, Plus, Target, Trophy } from 'lucide-react';
import { Workspace } from '@/lib/db/workspaces';

export default function RoadmapPage() {
  const { userId } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;

    const fetchWorkspaces = async () => {
      try {
        const response = await fetch('/api/workspaces');
        if (!response.ok) throw new Error('Failed to load workspaces');
        const data = await response.json();
        setWorkspaces(data.workspaces || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unknown error');
      } finally {
        setLoading(false);
      }
    };

    fetchWorkspaces();
  }, [userId]);

  if (loading) {
    return (
      <div className="page">
        <div className="skeleton h-6 w-64 mb-2" />
        <div className="skeleton h-4 w-80 mb-8" />
        <div className="flex items-center gap-2 text-sm text-fg-3">
          <span className="spinner" />
          <p>Loading your learning roadmap...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page text-fg">
      {/* Header */}
      <div className="mb-8">
        <Link href="/dashboard" className="inline-flex items-center gap-1 text-xs text-fg-3 hover:text-fg-2 transition-colors mb-3">
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
          Back to Dashboard
        </Link>
        <h1 className="text-[22px] font-semibold tracking-tight text-fg">Your Learning Roadmap</h1>
        <p className="mt-1 text-sm text-fg-2">
          Visual overview of your learning journey
        </p>
      </div>

      {error && (
        <div className="rounded-md bg-danger-soft border border-danger/25 px-4 py-3 text-sm text-danger mb-6">
          Error: {error}
        </div>
      )}

      {workspaces.length === 0 ? (
        <div className="empty-state">
          <div className="empty-state-icon">
            <MapIcon className="size-4" strokeWidth={1.75} />
          </div>
          <p className="text-sm font-medium text-fg">No workspaces yet</p>
          <Link
            href="/workspace/new"
            className="btn btn-primary mt-3"
          >
            <Plus strokeWidth={1.75} />
            Create Your First Workspace
          </Link>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Learning Journey Timeline */}
          <div className="card">
            <h2 className="text-sm font-semibold text-fg mb-6">Learning Journey</h2>
            <div>
              {workspaces.map((workspace, idx) => (
                <div key={workspace.$id} className="relative">
                  {/* Timeline line */}
                  {idx < workspaces.length - 1 && (
                    <div className="absolute left-[13px] top-9 bottom-0 w-px bg-line-strong" />
                  )}

                  {/* Timeline node */}
                  <div className="flex gap-4">
                    <div className="relative">
                      <div className="size-7 rounded-full bg-raised border border-line-strong flex items-center justify-center text-xs font-medium text-fg-2 tabular-nums flex-shrink-0">
                        {idx + 1}
                      </div>
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0 pb-8">
                      <Link
                        href={`/workspace/${workspace.$id}`}
                        className="block group"
                      >
                        <h3 className="text-sm font-semibold text-fg group-hover:text-accent-fg transition-colors">{workspace.title}</h3>
                        {workspace.description && (
                          <p className="text-sm text-fg-2 mt-0.5">{workspace.description}</p>
                        )}
                      </Link>

                      {/* Progress bar */}
                      <div className="mt-3 max-w-xl">
                        <div className="flex justify-between items-center mb-1.5">
                          <span className="text-xs text-fg-3 tabular-nums">
                            {workspace.completedUnits}/{workspace.totalUnits} units completed
                          </span>
                          <span className="text-xs font-medium text-fg-2 tabular-nums">
                            {Math.round(
                              (workspace.completedUnits / (workspace.totalUnits || 1)) * 100
                            )}%
                          </span>
                        </div>
                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{
                              width: `${
                                (workspace.completedUnits /
                                  (workspace.totalUnits || 1)) *
                                100
                              }%`,
                            }}
                          />
                        </div>
                      </div>

                      {/* Stats */}
                      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-fg-3">
                        <p>
                          <span className="font-medium text-fg tabular-nums">
                            {workspace.sourceCount}
                          </span>{' '}
                          Sources
                        </p>
                        <p>
                          <span className="font-medium text-fg tabular-nums">
                            {workspace.completedUnits}
                          </span>{' '}
                          Completed
                        </p>
                        <p>
                          <span className="font-medium text-fg tabular-nums">
                            {Math.floor(
                              Math.random() * 100
                            )}
                          </span>{' '}
                          Score
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Overall Stats */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatsCard
              icon={<Folder className="size-4" strokeWidth={1.75} />}
              title="Total Workspaces"
              value={workspaces.length}
            />
            <StatsCard
              icon={<BookOpen className="size-4" strokeWidth={1.75} />}
              title="Total Sources"
              value={workspaces.reduce((sum, ws) => sum + ws.sourceCount, 0)}
            />
            <StatsCard
              icon={<CircleCheck className="size-4" strokeWidth={1.75} />}
              title="Units Completed"
              value={workspaces.reduce((sum, ws) => sum + ws.completedUnits, 0)}
            />
            <StatsCard
              icon={<Target className="size-4" strokeWidth={1.75} />}
              title="Overall Progress"
              value={Math.round(
                (workspaces.reduce((sum, ws) => sum + ws.completedUnits, 0) /
                  Math.max(
                    1,
                    workspaces.reduce((sum, ws) => sum + ws.totalUnits, 0)
                  )) *
                  100
              )}
              unit="%"
            />
          </div>
        </div>
      )}

      {/* Tips */}
      <div className="mt-10">
        <h3 className="text-sm font-semibold text-fg mb-3">Learning Tips</h3>
        <ul className="space-y-2 text-fg-2 text-sm">
          <li className="flex gap-2"><Award className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Complete all sources in a workspace to earn a Skill Badge</li>
          <li className="flex gap-2"><Target className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Focus on one workspace at a time for better retention</li>
          <li className="flex gap-2"><NotebookPen className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Take detailed notes to reinforce learning</li>
          <li className="flex gap-2"><Brain className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Use active recall with flashcards and quizzes</li>
          <li className="flex gap-2"><Trophy className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Build your learning passport with badges and certificates</li>
        </ul>
      </div>
    </div>
  );
}

function StatsCard({
  icon,
  title,
  value,
  unit = '',
}: {
  icon: React.ReactNode;
  title: string;
  value: number;
  unit?: string;
}) {
  return (
    <div className="card">
      <div className="flex items-center justify-between text-xs font-medium text-fg-3">
        <p>{title}</p>
        <span className="text-fg-3">{icon}</span>
      </div>
      <p className="stat-value mt-2">
        {value}
        {unit}
      </p>
    </div>
  );
}
