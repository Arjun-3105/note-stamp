'use client';
import { useState } from 'react';

export function CopyButton() {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(window.location.href);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {}
      }}
      className="rounded-full border border-[#252B36] bg-[#151922] px-4 py-2 text-xs font-bold text-white hover:border-[#7C5CFF]/50"
    >
      {copied ? '✓ Link copied' : 'Copy verification link'}
    </button>
  );
}
