'use client';

import { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { linkifyCitations, citationChipText, type ParsedCitation } from '@/lib/citations';
import type { ChatMessage } from '@/hooks/useAssistant';

export interface MessageBubbleProps {
  message: ChatMessage;
  accentColor?: string;
  onCitationClick?: (citation: ParsedCitation) => void;
}

const PROSE =
  'prose prose-invert prose-sm max-w-none break-words prose-p:leading-relaxed prose-p:my-1.5 ' +
  'prose-pre:bg-surface prose-pre:border prose-pre:border-line prose-headings:text-fg prose-headings:font-semibold ' +
  'prose-p:text-fg prose-li:text-fg prose-strong:text-fg prose-strong:font-semibold prose-code:text-fg ' +
  'prose-a:text-accent-fg prose-li:my-0.5';

function citationTitle(c: ParsedCitation): string {
  return [c.sourceTitle, c.label, c.snippet ? `“${c.snippet}”` : ''].filter(Boolean).join('\n');
}

/** A numbered citation chip, e.g. [2], with the passage as a tooltip. */
export function CitationChip({
  citation,
  onClick,
}: {
  citation: ParsedCitation;
  onClick?: (citation: ParsedCitation) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block align-baseline">
      <button
        type="button"
        onClick={e => {
          e.preventDefault();
          onClick?.(citation);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label={`Citation ${citationChipText(citation)}: ${citation.label}`}
        className="chip mx-0.5 !h-[18px] !px-1.5 !text-[10.5px] tabular-nums align-[0.1em] transition-colors hover:!bg-accent-soft hover:!text-accent-fg hover:!border-transparent"
        style={{
          cursor: onClick ? 'pointer' : 'default',
        }}
      >
        {citation.n !== undefined ? `[${citation.n}]` : citationChipText(citation)}
      </button>
      {open && (
        <span
          role="tooltip"
          className="overlay !rounded-md absolute z-50 left-1/2 -translate-x-1/2 bottom-full mb-1.5 w-64 px-3 py-2.5 text-left text-xs leading-snug text-fg-2 pointer-events-none"
        >
          {citation.sourceTitle && <span className="block font-medium text-fg truncate">{citation.sourceTitle}</span>}
          <span className="block text-fg-3 mt-0.5">{citation.label}</span>
          {citation.snippet && <span className="block mt-1.5 text-fg-2 line-clamp-4">“{citation.snippet}”</span>}
        </span>
      )}
    </span>
  );
}

/** Markdown with [n] / legacy citations turned into clickable chips, in one render pass. */
export function CitedMarkdown({
  text,
  citations,
  onCitationClick,
}: {
  text: string;
  citations?: ChatMessage['citations'];
  onCitationClick?: (citation: ParsedCitation) => void;
}) {
  const { markdown, citations: parsed } = useMemo(() => linkifyCitations(text, citations), [text, citations]);
  return (
    <div className={PROSE}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children, ...rest }) => {
            const m = href?.match(/^#cite-(\d+)$/);
            if (m) {
              const c = parsed[Number(m[1])];
              if (c) return <CitationChip citation={c} onClick={onCitationClick} />;
            }
            return (
              <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
                {children}
              </a>
            );
          },
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}

export function MessageBubble({ message, onCitationClick }: MessageBubbleProps) {
  const isUser = message.role === 'user';

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={
          isUser
            ? 'max-w-[85%] px-3.5 py-2 text-[13.5px] leading-relaxed text-fg bg-raised border border-line rounded-lg'
            : 'w-full py-0.5 text-[13.5px] leading-relaxed text-fg'
        }
      >
        {isUser ? (
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        ) : (
          <>
            <CitedMarkdown text={message.content} citations={message.citations} onCitationClick={onCitationClick} />
            {message.streaming && (
              <span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle animate-pulse rounded-[1px] bg-fg-3" />
            )}
            {message.stopped && <p className="mt-1 text-xs text-fg-3">Stopped</p>}
          </>
        )}
      </div>
    </div>
  );
}
