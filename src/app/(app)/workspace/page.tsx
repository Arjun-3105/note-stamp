'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import { Folder, FolderOpen, Plus, ChevronRight } from 'lucide-react';
import { Workspace } from '@/lib/db/workspaces';
import { CreateWorkspaceModal } from '@/components/workspace/CreateWorkspaceModal';

export default function WorkspaceListPage() {
  const { userId } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  useEffect(() => {
    if (!userId) return;
    fetch('/api/workspaces')
      .then((r) => (r.ok ? r.json() : Promise.reject('Failed to load workspaces')))
      .then((d) => setWorkspaces(d.workspaces || []))
      .catch((e) => setError(String(e)))
      .finally(() => setLoading(false));
  }, [userId]);

  return (
    <div className="page text-fg">
      <div className="space-y-8">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-fg-3 mb-2">
              <Link href="/dashboard" className="hover:text-fg-2 transition-colors">
                Dashboard
              </Link>
              <ChevronRight className="size-3" strokeWidth={1.75} />
              <span className="text-fg-2">My Learning</span>
            </div>
            <h1 className="text-[22px] font-semibold text-fg tracking-tight">
              My Learning Workspaces
            </h1>
            <p className="text-fg-2 text-sm mt-1 tabular-nums">
              {workspaces.length} workspace{workspaces.length !== 1 ? 's' : ''} total
            </p>
          </div>

          <button
            onClick={() => setIsModalOpen(true)}
            className="btn btn-primary shrink-0"
          >
            <Plus strokeWidth={1.75} />
            <span>New Workspace</span>
          </button>
        </div>

        {error && (
          <div className="px-4 py-3 rounded-md bg-danger-soft border border-danger/25 text-danger text-sm">
            {error}
          </div>
        )}

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="card space-y-3">
                <div className="skeleton h-8 w-8" />
                <div className="skeleton h-4 w-2/3" />
                <div className="skeleton h-3 w-full" />
              </div>
            ))}
          </div>
        ) : workspaces.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <FolderOpen className="size-4" strokeWidth={1.75} />
            </div>
            <p className="text-sm font-semibold text-fg">No workspaces yet</p>
            <p className="text-sm text-fg-2 max-w-sm mx-auto">
              Create a workspace to organize your YouTube videos, PDFs, and notes by course or subject.
            </p>
            <button
              onClick={() => setIsModalOpen(true)}
              className="btn btn-primary mt-3"
            >
              <Plus strokeWidth={1.75} />
              <span>Create your first workspace</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {workspaces.map((ws) => (
              <Link
                key={ws.$id}
                href={`/workspace/${ws.$id}`}
                className="card card-hover flex flex-col justify-between gap-4 group"
                style={{ textDecoration: 'none' }}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="size-8 rounded-sm bg-raised border border-line text-fg-2 flex items-center justify-center">
                      <Folder className="size-4" strokeWidth={1.75} />
                    </span>
                    <span className="chip chip-success capitalize">
                      {ws.status || 'Active'}
                    </span>
                  </div>

                  <h3 className="text-sm font-semibold text-fg line-clamp-1">
                    {ws.title}
                  </h3>

                  {ws.description && (
                    <p className="text-sm text-fg-2 line-clamp-2 leading-relaxed">
                      {ws.description}
                    </p>
                  )}
                </div>

                <div className="pt-3 border-t border-line flex items-center justify-between text-xs text-fg-3">
                  <span className="tabular-nums">{ws.sourceCount || 0} material sources</span>
                  <span className="inline-flex items-center gap-1 text-fg-2 group-hover:text-fg transition-colors">
                    Open
                    <ChevronRight className="size-3.5" strokeWidth={1.75} />
                  </span>
                </div>
              </Link>
            ))}

            {/* Create Card */}
            <button
              onClick={() => setIsModalOpen(true)}
              className="rounded-lg border border-dashed border-line-strong p-5 flex flex-col items-center justify-center gap-2 hover:bg-hover transition-colors text-center cursor-pointer min-h-[160px]"
            >
              <div className="size-8 rounded-sm bg-raised border border-line text-fg-2 flex items-center justify-center">
                <Plus className="size-4" strokeWidth={1.75} />
              </div>
              <span className="text-sm font-medium text-fg-2">
                Create New Workspace
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Global Modal */}
      <CreateWorkspaceModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
    </div>
  );
}
