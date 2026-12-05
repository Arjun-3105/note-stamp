'use client';
import { useState } from 'react';
import { Check, Copy, Link2 } from 'lucide-react';

/**
 * Without `value`: copies the current page URL (labelled button).
 * With `value`: a small icon-only button that copies that string (hashes, addresses).
 */
export function CopyButton({ value }: { value?: string } = {}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value ?? window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  if (value !== undefined) {
    return (
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? 'Copied' : 'Copy to clipboard'}
        title={copied ? 'Copied' : 'Copy'}
        className="btn btn-ghost btn-sm btn-icon !size-6 shrink-0 text-fg-3"
      >
        {copied ? <Check className="text-success" strokeWidth={1.75} /> : <Copy strokeWidth={1.75} />}
      </button>
    );
  }

  return (
    <button type="button" onClick={copy} className="btn btn-secondary btn-sm">
      {copied ? <Check className="text-success" strokeWidth={1.75} /> : <Link2 strokeWidth={1.75} />}
      {copied ? 'Link copied' : 'Copy verification link'}
    </button>
  );
}
