'use client';

import { ArrowRight, CircleCheck, PenLine } from 'lucide-react';

export interface CorrectionData {
  original: string;
  corrected: string;
  feedback: string;
  improvements: string[];
}

interface CorrectionDiffProps {
  correction: CorrectionData;
}

export function CorrectionDiff({ correction }: CorrectionDiffProps) {
  const isCorrect = correction.original.trim() === correction.corrected.trim();

  return (
    <div className="mt-3 rounded-md border border-line bg-surface overflow-hidden text-sm">
      {/* Header */}
      <div
        className={`px-4 py-2 font-medium text-xs flex items-center gap-1.5 border-b border-line ${
          isCorrect
            ? 'bg-success-soft text-success'
            : 'bg-warn-soft text-warn'
        }`}
      >
        {isCorrect
          ? <><CircleCheck className="size-3.5" strokeWidth={1.75} />Looks correct</>
          : <><PenLine className="size-3.5" strokeWidth={1.75} />Corrections suggested</>}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-line">
        {/* Original */}
        <div className="p-4">
          <p className="text-xs text-danger font-medium mb-2">Original</p>
          <p className="text-fg-2 whitespace-pre-wrap leading-relaxed">{correction.original}</p>
        </div>

        {/* Corrected */}
        <div className="p-4">
          <p className="text-xs text-success font-medium mb-2">Corrected</p>
          <p className="text-fg-2 whitespace-pre-wrap leading-relaxed">
            {correction.corrected || correction.original}
          </p>
        </div>
      </div>

      {/* Feedback */}
      {correction.feedback && (
        <div className="px-4 py-3 border-t border-line">
          <p className="text-xs text-fg-3 font-medium mb-1">Feedback</p>
          <p className="text-fg-2 text-sm leading-relaxed">{correction.feedback}</p>
        </div>
      )}

      {/* Improvements list */}
      {correction.improvements && correction.improvements.length > 0 && (
        <div className="px-4 py-3 border-t border-line">
          <p className="text-xs text-fg-3 font-medium mb-2">Improvements made</p>
          <ul className="space-y-1">
            {correction.improvements.map((item, i) => (
              <li key={i} className="flex items-start gap-2 text-fg-2 text-sm">
                <ArrowRight className="size-3.5 text-fg-3 mt-1 shrink-0" strokeWidth={1.75} />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
