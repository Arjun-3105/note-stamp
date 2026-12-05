'use client';

import { useState } from 'react';
import { Lightbulb } from 'lucide-react';

interface HintData {
  nudge: string;
  relatedConcept?: string;
}

interface HintOverlayProps {
  hint: HintData;
  onClose: () => void;
}

export function HintOverlay({ hint, onClose }: HintOverlayProps) {
  return (
    <div
      className="backdrop fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      <div
        className="overlay relative mx-4 w-full max-w-md p-6"
        onClick={e => e.stopPropagation()}
      >
        {/* Icon */}
        <div className="mb-4 flex items-center gap-3">
          <div className="empty-state-icon !mb-0">
            <Lightbulb className="size-4" strokeWidth={1.75} />
          </div>
          <h3 className="text-base font-semibold tracking-tight text-fg">Hint</h3>
        </div>

        {/* Nudge */}
        <p className="text-sm text-fg-2 leading-relaxed mb-4">{hint.nudge}</p>

        {/* Related concept */}
        {hint.relatedConcept && (
          <div className="rounded-md bg-raised border border-line px-4 py-3 mb-4">
            <p className="text-xs text-fg-3 font-medium mb-0.5">Review this concept</p>
            <p className="text-fg text-sm">{hint.relatedConcept}</p>
          </div>
        )}

        <button
          onClick={onClose}
          className="btn btn-primary w-full"
        >
          Got it, back to quiz
        </button>
      </div>
    </div>
  );
}

// ─── QuizHintButton ───────────────────────────────────────────────────────────

interface QuizHintButtonProps {
  quizAttemptId: string;
  questionId: string;
}

export function QuizHintButton({ quizAttemptId, questionId }: QuizHintButtonProps) {
  const [hint, setHint] = useState<HintData | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestHint = async () => {
    if (loading) return;
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/ai/assistant/hint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: 'I need a hint for this question.',
          contextType: 'quiz',
          contextId: quizAttemptId,
          questionId,
        }),
      });

      if (!res.ok) throw new Error('Failed to get hint');
      const data = await res.json();

      setHint({ nudge: data.hint, relatedConcept: data.relatedConcept });
      setOpen(true);
    } catch {
      setError('Could not get a hint right now. Try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        onClick={requestHint}
        disabled={loading}
        className="mt-3 inline-flex items-center gap-1 text-xs text-accent-fg hover:underline underline-offset-2 transition-colors disabled:opacity-50"
      >
        {loading ? 'Getting hint…' : <><Lightbulb className="size-3.5" strokeWidth={1.75} />Need a hint?</>}
      </button>

      {error && <p className="mt-1 text-xs text-danger">{error}</p>}

      {open && hint && (
        <HintOverlay hint={hint} onClose={() => setOpen(false)} />
      )}
    </>
  );
}
