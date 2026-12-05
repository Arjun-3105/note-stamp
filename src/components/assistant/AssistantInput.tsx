'use client';

import { useState, useRef, useEffect } from 'react';
import { ArrowUp } from 'lucide-react';

export interface AssistantInputProps {
  onSubmit: (message: string) => void;
  disabled?: boolean;
  placeholder?: string;
  multiline?: boolean;
}

export function AssistantInput({
  onSubmit,
  disabled = false,
  placeholder = 'Type a message…',
  multiline = false,
}: AssistantInputProps) {
  const [input, setInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = Math.min(textareaRef.current.scrollHeight, 120) + 'px';
    }
  }, [input]);

  const handleSubmit = () => {
    if (input.trim() && !disabled) {
      onSubmit(input.trim());
      setInput('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <div
      className="flex items-end gap-2 w-full rounded-md pl-3 pr-1.5 py-1.5 bg-surface border border-line-strong transition-colors focus-within:border-accent focus-within:ring-[3px] focus-within:ring-accent/20"
    >
      <textarea
        ref={textareaRef}
        rows={1}
        value={input}
        onChange={e => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        disabled={disabled}
        className="flex-1 bg-transparent text-fg placeholder:text-fg-3 text-sm resize-none outline-none focus-visible:outline-none min-h-[24px] max-h-[120px] leading-6 py-0.5"
        style={{ scrollbarWidth: 'none' }}
      />
      <button
        onClick={handleSubmit}
        disabled={disabled || !input.trim()}
        aria-label="Send message"
        className="btn btn-primary btn-icon btn-sm shrink-0"
      >
        <ArrowUp strokeWidth={2} />
      </button>
    </div>
  );
}
