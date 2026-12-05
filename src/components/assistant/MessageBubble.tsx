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
  'prose-pre:bg-[#0F1115] prose-pre:border prose-pre:border-[#252B36] prose-headings:text-[#F5F6F8] ' +
  'prose-a:text-[#7C5CFF] prose-li:my-0.5';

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
        className="mx-[1px] px-1 rounded-md text-[0.78em] font-semibold leading-none transition-colors hover:bg-[#52ebcf26]"
        style={{
          color: '#52ebcf',
          background: 'rgba(82,235,207,0.1)',
          border: '1px solid rgba(82,235,207,0.25)',
          verticalAlign: 'super',
          cursor: onClick ? 'pointer' : 'default',
        }}
      >
        {citation.n !== undefined ? `[${citation.n}]` : citationChipText(citation)}
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute z-50 left-1/2 -translate-x-1/2 bottom-full mb-1.5 w-64 rounded-lg px-2.5 py-2 text-left text-[11px] leading-snug shadow-xl pointer-events-none"
          style={{ background: '#0F1115', border: '1px solid #252B36', color: '#C5C9D3' }}
        >
          {citation.sourceTitle && <span className="block font-semibold text-white truncate">{citation.sourceTitle}</span>}
          <span className="block text-[#52ebcf]">{citation.label}</span>
          {citation.snippet && <span className="block mt-1 text-[#A2A8B5] line-clamp-4">“{citation.snippet}”</span>}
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

export function MessageBubble({ message, accentColor = '#7C5CFF', onCitationClick }: MessageBubbleProps) {
  const isUser = message.role === 'user';

  return (
    <div className={`flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}>
      {!isUser && (
        <div
          className="w-7 h-7 rounded-[10px] flex items-center justify-center text-white text-[11px] font-extrabold shrink-0 mt-0.5 shadow-sm"
          style={{ background: `linear-gradient(135deg, ${accentColor}, ${accentColor}cc)` }}
        >
          ✦
        </div>
      )}
      <div
        className="max-w-[85%] px-4 py-2.5 text-[13.5px] leading-relaxed shadow-sm"
        style={
          isUser
            ? {
                background: '#1e1e28',
                color: '#F5F6F8',
                borderRadius: '18px 18px 4px 18px',
                border: '1px solid #252B36',
              }
            : {
                background: `${accentColor}0d`,
                color: '#F5F6F8',
                borderRadius: '18px 18px 18px 4px',
                border: `1px solid ${accentColor}20`,
              }
        }
      >
        {isUser ? (
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        ) : (
          <>
            <CitedMarkdown text={message.content} citations={message.citations} onCitationClick={onCitationClick} />
            {message.streaming && (
              <span className="inline-block w-1.5 h-3.5 ml-0.5 align-middle animate-pulse" style={{ background: accentColor }} />
            )}
            {message.stopped && <p className="mt-1 text-[11px] text-[#A2A8B5] italic">Stopped</p>}
          </>
        )}
      </div>
    </div>
  );
}
