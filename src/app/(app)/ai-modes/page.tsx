'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@clerk/nextjs';
import { ArrowRight, ChevronRight, CodeXml, Layers, ListChecks, Mic, Network, Sigma } from 'lucide-react';

interface WorkspaceItem {
  $id: string;
  title: string;
  description?: string;
}

export default function AIModesPage() {
  const { userId } = useAuth();
  const [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]);
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) return;

    async function loadWorkspaces() {
      try {
        const res = await fetch('/api/workspaces');
        if (res.ok) {
          const data = await res.json();
          const list = data.workspaces || [];
          setWorkspaces(list);
          if (list.length > 0) {
            setSelectedWorkspace(list[0].$id);
          }
        }
      } catch (err) {
        console.error('Failed to load workspaces:', err);
      } finally {
        setLoading(false);
      }
    }

    loadWorkspaces();
  }, [userId]);

  const modes = [
    {
      id: 'flashcards',
      title: 'Smart Flashcards',
      icon: Layers,
      description: 'Anki-style active recall with source-grounded questions, chunk references, and confidence scoring.',
      badge: 'Spaced Repetition',
      actionUrl: selectedWorkspace ? `/workspace/${selectedWorkspace}` : '/workspace',
      color: '',
      badgeColor: 'chip',
    },
    {
      id: 'concept-map',
      title: 'Interactive Concept Map',
      icon: Network,
      description: 'Visual DAG node relationships extracted directly from your study material.',
      badge: 'Visual Learning',
      actionUrl: selectedWorkspace ? `/workspace/${selectedWorkspace}` : '/workspace',
      color: '',
      badgeColor: 'chip',
    },
    {
      id: 'quiz',
      title: 'AI Quiz & Exam Generator',
      icon: ListChecks,
      description: 'Generate practice tests with instant grading, detailed explanations, and retry checkpoints.',
      badge: 'Evaluation',
      actionUrl: selectedWorkspace ? `/workspace/${selectedWorkspace}` : '/workspace',
      color: '',
      badgeColor: 'chip',
    },
    {
      id: 'sandbox',
      title: 'Code Sandbox & Trace Solver',
      icon: CodeXml,
      description: 'Execute code snippets with real execution tracing, variable call stacks, and bug location.',
      badge: 'Practical Execution',
      actionUrl: selectedWorkspace ? `/workspace/${selectedWorkspace}` : '/workspace',
      color: '',
      badgeColor: 'chip',
    },
    {
      id: 'math',
      title: 'Math & Formula Solver',
      icon: Sigma,
      description: 'Step-by-step LaTeX formula parsing, proof checks, and interactive calculation steps.',
      badge: 'STEM & Math',
      actionUrl: selectedWorkspace ? `/workspace/${selectedWorkspace}` : '/workspace',
      color: '',
      badgeColor: 'chip',
    },
    {
      id: 'voice',
      title: 'Voice AI Assistant',
      icon: Mic,
      description: 'Real-time conversational voice tutor that asks questions and corrects misunderstandings.',
      badge: 'Audio Interactivity',
      actionUrl: selectedWorkspace ? `/workspace/${selectedWorkspace}` : '/workspace',
      color: '',
      badgeColor: 'chip',
    },
  ];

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
              <span className="text-fg-2">AI Modes</span>
            </div>
            <h1 className="text-[22px] font-semibold text-fg tracking-tight">
              AI Learning Engines &amp; Modes
            </h1>
            <p className="text-fg-2 text-sm mt-1">
              Choose an AI study mode to analyze, test, and master your learning materials.
            </p>
          </div>

          {/* Workspace Selector */}
          {workspaces.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="label">Workspace</span>
              <select
                value={selectedWorkspace}
                onChange={(e) => setSelectedWorkspace(e.target.value)}
                className="input cursor-pointer"
                style={{ width: 'auto', minWidth: 180, height: 32, fontSize: 13 }}
              >
                {workspaces.map((ws) => (
                  <option key={ws.$id} value={ws.$id}>
                    {ws.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Modes Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {modes.map((mode) => {
            const Icon = mode.icon;
            return (
            <div
              key={mode.id}
              className={`card ${mode.color} flex flex-col justify-between gap-4`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="size-8 rounded-sm bg-raised border border-line text-fg-2 flex items-center justify-center">
                    <Icon className="size-4" strokeWidth={1.75} />
                  </span>
                  <span className={mode.badgeColor}>
                    {mode.badge}
                  </span>
                </div>

                <h3 className="text-sm font-semibold text-fg">{mode.title}</h3>
                <p className="text-sm text-fg-2 leading-relaxed">{mode.description}</p>
              </div>

              <div className="pt-4 border-t border-line">
                <Link
                  href={mode.actionUrl}
                  className="btn btn-secondary w-full"
                >
                  Launch {mode.title}
                  <ArrowRight strokeWidth={1.75} />
                </Link>
              </div>
            </div>
          );
          })}
        </div>
      </div>
    </div>
  );
}
