'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FolderPlus, X } from 'lucide-react';

interface CreateWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (newWorkspace: any) => void;
}

export function CreateWorkspaceModal({ isOpen, onClose, onSuccess }: CreateWorkspaceModalProps) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Workspace title is required');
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
      setTitle('');
      setDescription('');
      onClose();
      if (onSuccess) {
        onSuccess(workspace);
      } else {
        router.push(`/workspace/${workspace.$id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="overlay w-full max-w-md p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="size-7 rounded-sm bg-raised border border-line text-fg-2 flex items-center justify-center">
              <FolderPlus className="size-4" strokeWidth={1.75} />
            </span>
            <h2 className="text-base font-semibold tracking-tight text-fg">Create New Workspace</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="btn btn-ghost btn-icon btn-sm"
          >
            <X strokeWidth={1.75} />
          </button>
        </div>

        {error && (
          <div className="px-3 py-2 text-sm rounded-sm bg-danger-soft text-danger border border-danger/25">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label block mb-1.5">
              Workspace title <span className="text-danger">*</span>
            </label>
            <input
              type="text"
              placeholder="e.g. Data Structures & Algorithms, Physics 101"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="input w-full"
              autoFocus
            />
          </div>

          <div>
            <label className="label block mb-1.5">
              Description <span className="text-fg-3 font-normal">(optional)</span>
            </label>
            <textarea
              placeholder="Add learning goals or topic notes for this workspace..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="input w-full resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary"
            >
              {loading ? (
                <>
                  <span className="spinner" />
                  <span>Creating...</span>
                </>
              ) : (
                'Create Workspace'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
