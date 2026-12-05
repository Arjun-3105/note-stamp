'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@clerk/nextjs';
import { ArrowRight, ChevronRight, Eye, NotebookPen, Plus, Search, X } from 'lucide-react';

interface SourceNoteItem {
  sourceId: string;
  sourceTitle: string;
  workspaceId: string;
  sourceType: string;
  noteContent: string | null;
  updatedAt?: string;
}

export default function NotesPage() {
  const { userId } = useAuth();
  const [sourcesNotes, setSourcesNotes] = useState<SourceNoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNote, setSelectedNote] = useState<SourceNoteItem | null>(null);

  useEffect(() => {
    if (!userId) return;

    async function loadNotesData() {
      try {
        const wsRes = await fetch('/api/workspaces');
        if (!wsRes.ok) throw new Error('Failed to load workspaces');
        const wsData = await wsRes.json();
        const workspaces = wsData.workspaces || [];

        const items: SourceNoteItem[] = [];

        for (const ws of workspaces) {
          const sourcesRes = await fetch(`/api/sources?workspaceId=${ws.$id}`);
          if (sourcesRes.ok) {
            const sourcesData = await sourcesRes.json();
            const sources = sourcesData.sources || [];

            for (const s of sources) {
              const noteRes = await fetch(`/api/notes?sourceId=${s.$id}`);
              let noteContent: string | null = null;
              let updatedAt = s.createdAt;
              if (noteRes.ok) {
                const noteData = await noteRes.json();
                if (noteData.note) {
                  noteContent = noteData.note.content || null;
                  updatedAt = noteData.note.updatedAt || s.createdAt;
                }
              }
              items.push({
                sourceId: s.$id,
                sourceTitle: s.title || 'Untitled Source',
                workspaceId: ws.$id,
                sourceType: s.type || s.sourceType || 'text',
                noteContent,
                updatedAt,
              });
            }
          }
        }
        setSourcesNotes(items);
      } catch (err) {
        console.error('Error loading notes:', err);
      } finally {
        setLoading(false);
      }
    }

    loadNotesData();
  }, [userId]);

  const filteredNotes = sourcesNotes.filter((item) => {
    const q = searchQuery.toLowerCase();
    return (
      item.sourceTitle.toLowerCase().includes(q) ||
      (item.noteContent && item.noteContent.toLowerCase().includes(q))
    );
  });

  return (
    <div className="page text-fg">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-fg-3 mb-2">
              <Link href="/dashboard" className="hover:text-fg-2 transition-colors">
                Dashboard
              </Link>
              <ChevronRight className="size-3" strokeWidth={1.75} />
              <span className="text-fg-2">Notes</span>
            </div>
            <h1 className="text-[22px] font-semibold text-fg tracking-tight">
              My Study Notes &amp; Summaries
            </h1>
            <p className="text-fg-2 text-sm mt-1">
              Access, view, and organize notes generated across all your learning sources.
            </p>
          </div>
          <Link
            href="/workspace"
            className="btn btn-secondary shrink-0"
          >
            Go to Workspaces
            <ArrowRight strokeWidth={1.75} />
          </Link>
        </div>

        {/* Search Bar */}
        <div className="relative max-w-md">
          <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-fg-3 pointer-events-none" strokeWidth={1.75} />
          <input
            type="text"
            placeholder="Search notes by title or content..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="input"
            style={{ paddingLeft: 36, paddingRight: 64 }}
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="btn btn-ghost btn-sm absolute right-1 top-1/2 -translate-y-1/2"
            >
              Clear
            </button>
          )}
        </div>

        {/* Notes Content */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[0, 1, 2].map((i) => (
              <div key={i} className="card space-y-3">
                <div className="skeleton h-4 w-16" />
                <div className="skeleton h-4 w-2/3" />
                <div className="skeleton h-16 w-full" />
              </div>
            ))}
          </div>
        ) : filteredNotes.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">
              <NotebookPen className="size-4" strokeWidth={1.75} />
            </div>
            <p className="text-sm font-semibold text-fg">No notes found</p>
            <p className="text-sm text-fg-2 max-w-sm mx-auto">
              Import a PDF, YouTube video, or text source into a workspace to generate and write notes.
            </p>
            <Link
              href="/import"
              className="btn btn-primary mt-3"
            >
              <Plus strokeWidth={1.75} />
              Create New Note Source
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredNotes.map((item) => {
              const plainText = item.noteContent
                ? item.noteContent.replace(/<[^>]*>/g, '').trim()
                : 'No custom notes added yet. Click to view and editor in workspace.';

              return (
                <div
                  key={item.sourceId}
                  className="card card-hover flex flex-col justify-between"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="chip capitalize">
                        {item.sourceType}
                      </span>
                      <span className="text-xs text-fg-3 tabular-nums">
                        {new Date(item.updatedAt || Date.now()).toLocaleDateString()}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-fg line-clamp-1">
                      {item.sourceTitle}
                    </h3>

                    <p className="text-sm text-fg-2 line-clamp-4 leading-relaxed">
                      {plainText}
                    </p>
                  </div>

                  <div className="pt-3 mt-4 border-t border-line flex items-center justify-between">
                    <button
                      onClick={() => setSelectedNote(item)}
                      className="btn btn-ghost btn-sm -ml-2.5"
                    >
                      <Eye strokeWidth={1.75} />
                      Quick View
                    </button>
                    <Link
                      href={`/workspace/${item.workspaceId}/${item.sourceId}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline underline-offset-2"
                    >
                      Open in Workspace
                      <ArrowRight className="size-3.5" strokeWidth={1.75} />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Modal for Quick View */}
        {selectedNote && (
          <div className="backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="overlay max-w-2xl w-full p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-base font-semibold tracking-tight text-fg truncate">{selectedNote.sourceTitle}</h3>
                <button
                  onClick={() => setSelectedNote(null)}
                  aria-label="Close"
                  className="btn btn-ghost btn-icon btn-sm"
                >
                  <X strokeWidth={1.75} />
                </button>
              </div>

              <div className="max-h-96 overflow-y-auto p-4 bg-raised border border-line rounded-md text-sm text-fg-2 leading-relaxed whitespace-pre-wrap">
                {selectedNote.noteContent
                  ? selectedNote.noteContent.replace(/<[^>]*>/g, '')
                  : 'No custom note written for this source yet.'}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  onClick={() => setSelectedNote(null)}
                  className="btn btn-secondary"
                >
                  Close
                </button>
                <Link
                  href={`/workspace/${selectedNote.workspaceId}/${selectedNote.sourceId}`}
                  className="btn btn-primary"
                >
                  Edit Note in Workspace
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
