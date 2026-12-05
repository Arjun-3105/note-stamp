'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Lightbulb } from 'lucide-react';

export default function NewWorkspacePage() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Title is required');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/workspaces/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, description }),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || 'Failed to create workspace');
      }

      const workspace = await response.json();
      router.push(`/workspace/${workspace.$id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="page">
      <div className="max-w-xl mx-auto">
        <Link href="/workspace" className="inline-flex items-center gap-1 text-xs text-fg-3 hover:text-fg-2 transition-colors mb-4">
          <ArrowLeft className="size-3.5" strokeWidth={1.75} />
          Back to Workspaces
        </Link>

        <h1 className="text-[22px] font-semibold tracking-tight text-fg mb-1">Create New Workspace</h1>
        <p className="text-sm text-fg-2 mb-8">
          Organize your learning with dedicated workspaces for each topic or project.
        </p>

        {error && (
          <div className="rounded-md bg-danger-soft border border-danger/25 px-4 py-3 text-sm text-danger mb-6">
            Error: {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="card space-y-5">
          <div>
            <label htmlFor="title" className="block text-[13px] font-medium text-fg-2 mb-1.5">
              Workspace Title *
            </label>
            <input
              id="title"
              type="text"
              placeholder="e.g., Advanced TypeScript, Machine Learning Fundamentals"
              value={title}
              onChange={e => setTitle(e.target.value)}
              className="input"
              autoFocus
            />
            <p className="mt-1.5 text-xs text-fg-3">
              Give your workspace a clear, descriptive name
            </p>
          </div>

          <div>
            <label htmlFor="description" className="block text-[13px] font-medium text-fg-2 mb-1.5">
              Description
            </label>
            <textarea
              id="description"
              placeholder="Optional: Add goals, notes, or context for this workspace..."
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={4}
              className="input"
            />
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t border-line">
            <Link
              href="/workspace"
              className="btn btn-secondary"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary"
            >
              {loading ? 'Creating...' : 'Create Workspace'}
            </button>
          </div>
        </form>

        <div className="mt-8">
          <h3 className="text-sm font-semibold text-fg mb-3">Workspace Tips</h3>
          <ul className="space-y-2 text-sm text-fg-2">
            <li className="flex gap-2"><Lightbulb className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Create separate workspaces for different courses, books, or projects</li>
            <li className="flex gap-2"><Lightbulb className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Use descriptive titles so you can easily find them later</li>
            <li className="flex gap-2"><Lightbulb className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />You can add sources (videos, PDFs, URLs) to your workspace once created</li>
            <li className="flex gap-2"><Lightbulb className="size-4 shrink-0 mt-0.5 text-fg-3" strokeWidth={1.75} />Track progress and earn badges as you complete learning goals</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
