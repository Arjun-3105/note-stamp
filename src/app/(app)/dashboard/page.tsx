'use client';

import { useEffect, useState } from 'react';
import { useUser } from '@clerk/nextjs';
import Link from 'next/link';
import { CreateWorkspaceModal } from '@/components/workspace/CreateWorkspaceModal';
import {
  ArrowRight,
  ArrowUpRight,
  Award,
  CodeXml,
  Download,
  FileText,
  Folder,
  FolderOpen,
  Layers,
  Link2,
  ListChecks,
  Network,
  Play,
  Plus,
  StickyNote,
} from 'lucide-react';

interface WorkspaceSummary {
  $id: string;
  title: string;
  description?: string;
  sourceCount?: number;
  completedUnits?: number;
  totalUnits?: number;
  createdAt: string;
}

interface SourceSummary {
  $id: string;
  title: string;
  sourceType: string;
  workspaceId: string;
  createdAt: string;
}

export default function DashboardPage() {
  const { user } = useUser();
  const firstName = user?.firstName || 'there';

  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [recentSources, setRecentSources] = useState<SourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [review, setReview] = useState<{ dueToday: number; streak: number } | null>(null);

  useEffect(() => {
    async function loadDashboard() {
      try {
        const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
        fetch(`/api/dashboard?tz=${tz}`)
          .then(r => (r.ok ? r.json() : null))
          .then(d => d?.review && setReview({ dueToday: d.review.dueToday ?? 0, streak: d.review.streak ?? 0 }))
          .catch(() => {});

        const wsRes = await fetch('/api/workspaces');
        if (wsRes.ok) {
          const wsData = await wsRes.json();
          const list: WorkspaceSummary[] = wsData.workspaces || [];
          setWorkspaces(list);

          const perWorkspace = await Promise.all(
            list.slice(0, 5).map(async ws => {
              const sRes = await fetch(`/api/workspaces/${ws.$id}/sources`);
              if (!sRes.ok) return [] as SourceSummary[];
              const sData = await sRes.json();
              return (sData.sources || []).map((s: Record<string, string>) => ({
                $id: s.$id,
                title: s.title || 'Untitled Source',
                sourceType: s.type || s.sourceType || 'text',
                workspaceId: ws.$id,
                createdAt: s.createdAt || new Date().toISOString(),
              })) as SourceSummary[];
            })
          );
          setRecentSources(
            perWorkspace
              .flat()
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .slice(0, 6)
          );
        }
      } catch (err) {
        console.error('Failed to load dashboard:', err);
      } finally {
        setLoading(false);
      }
    }

    loadDashboard();
  }, []);

  const totalSources = workspaces.reduce((acc, ws) => acc + (ws.sourceCount || 0), 0);

  const sourceIcon = (type: string) =>
    type === 'youtube' ? Play : type === 'pdf' ? FileText : type === 'url' || type === 'article' ? Link2 : StickyNote;

  return (
    <div className="page">
      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between mb-8">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-fg">Welcome back, {firstName}</h1>
          <p className="mt-1 text-sm text-fg-2">
            Import videos, articles and PDFs, then learn them with your tutor, flashcards and quizzes.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link href="/import" className="btn btn-secondary" style={{ textDecoration: 'none' }}>
            <Download strokeWidth={1.75} />
            Import material
          </Link>
          <button onClick={() => setIsModalOpen(true)} className="btn btn-primary">
            <Plus strokeWidth={2} />
            Create workspace
          </button>
        </div>
      </header>

      {/* Stats */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-px rounded-lg border border-line bg-line overflow-hidden mb-10">
        <div className="bg-surface p-5">
          <p className="label">Workspaces</p>
          <p className="stat-value mt-2">{workspaces.length}</p>
          <p className="mt-1 text-xs text-fg-3">Active learning spaces</p>
        </div>
        <div className="bg-surface p-5">
          <p className="label">Sources ingested</p>
          <p className="stat-value mt-2">{recentSources.length || totalSources}</p>
          <p className="mt-1 text-xs text-fg-3">PDFs, videos and docs</p>
        </div>
        <div className="bg-surface p-5">
          <p className="label">Due for review</p>
          <p className="stat-value mt-2">{review ? review.dueToday : '—'}</p>
          <Link href="/flashcards" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline" style={{ textDecoration: 'none' }}>
            {review && review.streak > 0 ? `${review.streak}-day streak · Review now` : 'Review flashcards'}
            <ArrowRight className="size-3" strokeWidth={2} />
          </Link>
        </div>
        <div className="bg-surface p-5">
          <p className="label">Achievements</p>
          <p className="stat-value mt-2 flex items-center gap-2"><Award className="size-5 text-fg-2" strokeWidth={1.75} />Proof</p>
          <Link href="/passport" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline" style={{ textDecoration: 'none' }}>
            View credentials
            <ArrowRight className="size-3" strokeWidth={2} />
          </Link>
        </div>
      </section>

      {/* Workspaces */}
      <section className="mb-10">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-semibold text-fg">Your workspaces</h2>
            <p className="text-xs text-fg-3 mt-0.5">Select a workspace to open your study materials</p>
          </div>
          <button onClick={() => setIsModalOpen(true)} className="btn btn-ghost btn-sm">
            <Plus strokeWidth={1.75} />
            New
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[0, 1, 2].map(i => (
              <div key={i} className="card space-y-3">
                <div className="skeleton h-4 w-2/3" />
                <div className="skeleton h-3 w-full" />
                <div className="skeleton h-3 w-1/3" />
              </div>
            ))}
          </div>
        ) : workspaces.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon"><FolderOpen className="size-4" strokeWidth={1.75} /></div>
            <h3 className="text-sm font-semibold text-fg">No workspaces yet</h3>
            <p className="text-sm text-fg-2 max-w-sm">
              Workspaces group your learning materials, YouTube videos, PDFs, and notes by subject.
            </p>
            <button onClick={() => setIsModalOpen(true)} className="btn btn-primary mt-2">
              <Plus strokeWidth={2} />
              Create your first workspace
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {workspaces.map((ws) => (
              <Link
                key={ws.$id}
                href={`/workspace/${ws.$id}`}
                className="card card-hover group flex flex-col gap-3"
                style={{ textDecoration: 'none' }}
              >
                <div className="flex items-center gap-2.5">
                  <span className="size-7 rounded-sm bg-raised border border-line flex items-center justify-center shrink-0">
                    <Folder className="size-3.5 text-fg-2" strokeWidth={1.75} />
                  </span>
                  <h3 className="text-sm font-medium text-fg line-clamp-1">{ws.title}</h3>
                </div>
                <p className="text-[13px] text-fg-2 line-clamp-2 leading-relaxed min-h-[2.5em]">
                  {ws.description || 'Auto-generated workspace from import'}
                </p>
                <div className="flex items-center justify-between text-xs text-fg-3 pt-3 border-t border-line">
                  <span className="tabular-nums">{ws.sourceCount || 0} sources</span>
                  <ArrowRight className="size-3.5 text-fg-3 group-hover:text-fg transition-colors" strokeWidth={1.75} />
                </div>
              </Link>
            ))}

            <button
              onClick={() => setIsModalOpen(true)}
              className="rounded-lg border border-dashed border-line-strong p-5 flex flex-col items-center justify-center gap-2 text-fg-3 hover:text-fg hover:bg-surface transition-colors min-h-[140px]"
            >
              <Plus className="size-4" strokeWidth={1.75} />
              <span className="text-[13px] font-medium">Create new workspace</span>
            </button>
          </div>
        )}
      </section>

      {/* Recent + tools */}
      <section className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <div className="lg:col-span-3">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-fg">Recent materials</h2>
            <Link href="/notes" className="btn btn-ghost btn-sm" style={{ textDecoration: 'none' }}>
              View all notes
            </Link>
          </div>

          {recentSources.length === 0 ? (
            <div className="rounded-lg border border-line bg-surface px-5 py-8 text-center text-sm text-fg-3">
              No recent material added yet.
            </div>
          ) : (
            <ul className="rounded-lg border border-line bg-surface divide-y divide-line overflow-hidden">
              {recentSources.map((source) => {
                const Icon = sourceIcon(source.sourceType);
                return (
                  <li key={source.$id}>
                    <Link
                      href={`/workspace/${source.workspaceId}/${source.$id}`}
                      className="group flex items-center gap-3 px-4 h-12 hover:bg-raised transition-colors"
                      style={{ textDecoration: 'none' }}
                    >
                      <Icon className="size-4 text-fg-3 shrink-0" strokeWidth={1.75} />
                      <span className="text-[13px] font-medium text-fg line-clamp-1 flex-1">{source.title}</span>
                      <span className="text-xs text-fg-3 capitalize hidden sm:inline">{source.sourceType}</span>
                      <ArrowUpRight className="size-3.5 text-fg-3 group-hover:text-fg transition-colors" strokeWidth={1.75} />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="lg:col-span-2">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-fg">Study tools</h2>
            <Link href="/ai-modes" className="btn btn-ghost btn-sm" style={{ textDecoration: 'none' }}>
              Explore all
            </Link>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {[
              { href: '/flashcards', title: 'Flashcards', desc: 'Spaced recall', Icon: Layers },
              { href: '/roadmap', title: 'Mind maps', desc: 'Visual graphs', Icon: Network },
              { href: '/ai-modes', title: 'AI quizzes', desc: 'Instant test', Icon: ListChecks },
              { href: '/ai-modes', title: 'Code sandbox', desc: 'Real trace', Icon: CodeXml },
            ].map(({ href, title, desc, Icon }) => (
              <Link
                key={title}
                href={href}
                className="card card-hover p-4 flex flex-col gap-2"
                style={{ textDecoration: 'none' }}
              >
                <Icon className="size-4 text-fg-2" strokeWidth={1.75} />
                <div>
                  <p className="text-[13px] font-medium text-fg">{title}</p>
                  <p className="text-xs text-fg-3">{desc}</p>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <CreateWorkspaceModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </div>
  );
}
