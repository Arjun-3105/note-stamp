/**
 * Cloze deletions in Anki syntax: "The {{c1::mitochondria}} makes {{c2::ATP::energy molecule}}."
 * Safe to import from client components (no Node APIs).
 */

const CLOZE_RE = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;

export interface ClozeDeletion {
  index: number;
  answer: string;
  hint?: string;
}

export function isCloze(text: string): boolean {
  CLOZE_RE.lastIndex = 0;
  return CLOZE_RE.test(text);
}

export function parseCloze(text: string): ClozeDeletion[] {
  const out: ClozeDeletion[] = [];
  for (const m of text.matchAll(CLOZE_RE)) {
    out.push({ index: Number(m[1]), answer: m[2].trim(), hint: m[3]?.trim() || undefined });
  }
  return out;
}

/** Question side: every deletion is hidden as [...] or [hint]. */
export function renderClozeFront(text: string): string {
  return text.replace(CLOZE_RE, (_m, _i, _answer, hint) => `[${hint ? String(hint).trim() : '…'}]`);
}

/** Answer side: deletions shown in place, wrapped in markers the UI can style. */
export function renderClozeBack(text: string, marker: [string, string] = ['**', '**']): string {
  return text.replace(CLOZE_RE, (_m, _i, answer) => `${marker[0]}${String(answer).trim()}${marker[1]}`);
}

/** Plain text with cloze markup removed (used for hashing and search). */
export function stripCloze(text: string): string {
  return text.replace(CLOZE_RE, (_m, _i, answer) => String(answer).trim());
}
