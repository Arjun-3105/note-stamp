'use client';

import { useState } from 'react';
import { AssistantMode, MODE_ICONS } from './AssistantPanel';
import { Check, ChevronDown } from 'lucide-react';

export interface ModeSelectorProps {
  mode: AssistantMode;
  onModeChange: (mode: AssistantMode) => void;
  disabled?: boolean;
}

const MODES: { value: AssistantMode; label: string; icon: string; color: string }[] = [
  { value: 'teacher',        label: 'Teacher',        icon: 'teacher',        color: 'var(--color-accent-fg)' },
  { value: 'corrector',      label: 'Corrector',      icon: 'corrector',      color: 'var(--color-accent-fg)' },
  { value: 'quiz_hint',      label: 'Quiz hint',      icon: 'quiz_hint',      color: 'var(--color-accent-fg)' },
  { value: 'roadmap_guide',  label: 'Roadmap guide',  icon: 'roadmap_guide',  color: 'var(--color-accent-fg)' },
  { value: 'problem_solver', label: 'Problem solver', icon: 'problem_solver', color: 'var(--color-accent-fg)' },
];

export function ModeSelector({ mode, onModeChange, disabled = false }: ModeSelectorProps) {
  const current = MODES.find(m => m.value === mode);
  const CurrentIcon = current ? MODE_ICONS[current.value] : null;
  const [open, setOpen] = useState(false);

  return (
    <div className="relative" onMouseLeave={() => setOpen(false)}>
      <button
        disabled={disabled}
        onClick={() => setOpen(o => !o)}
        className="btn btn-secondary btn-sm"
      >
        {CurrentIcon && <CurrentIcon className="text-fg-2" strokeWidth={1.75} />}
        <span>{current?.label}</span>
        <ChevronDown className="!size-3 text-fg-3" strokeWidth={1.75} />
      </button>

      {open && (
        <div
          className="overlay !rounded-md absolute right-0 top-full mt-1.5 w-52 overflow-hidden p-1 z-50"
        >
          {MODES.map(m => {
            const Icon = MODE_ICONS[m.value];
            return (
            <button
              key={m.value}
              onClick={() => { onModeChange(m.value); setOpen(false); }}
              disabled={disabled}
              className={`w-full text-left h-8 px-2 rounded-sm flex items-center gap-2.5 transition-colors hover:bg-hover ${mode === m.value ? 'bg-raised' : ''}`}
            >
              <Icon className="size-4 shrink-0 text-fg-2" strokeWidth={1.75} />
              <span className={`text-[13px] font-medium ${mode === m.value ? 'text-fg' : 'text-fg-2'}`}>
                {m.label}
              </span>
              {mode === m.value && (
                <Check className="ml-auto size-3.5" style={{ color: m.color }} strokeWidth={2} />
              )}
            </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

