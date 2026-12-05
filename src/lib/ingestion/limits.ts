/**
 * Size limits for imports. Generous enough for real study material (a
 * full-length lecture, a textbook), tight enough that one import cannot burn
 * thousands of embedding and study-guide tokens on content nobody can study
 * as a single source. Every limit can be raised with an env var.
 */
import { IngestError } from '@/lib/ingestion/errors';

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export const LIMITS = {
  /** Longest video imported from YouTube (default 4 hours). */
  maxVideoSeconds: envInt('MAX_VIDEO_SECONDS', 4 * 60 * 60),
  /** Longest video sent to Gemini to transcribe (video tokens are expensive; default 90 minutes). */
  maxGeminiVideoSeconds: envInt('MAX_GEMINI_VIDEO_SECONDS', 90 * 60),
  /** Longest transcript, fetched or pasted (default 60k words ≈ 6-7 hours of speech). */
  maxTranscriptWords: envInt('MAX_TRANSCRIPT_WORDS', 60_000),
  /** Longest article, PDF or pasted text (default 400k words ≈ a 1,200-page book). */
  maxSourceWords: envInt('MAX_SOURCE_WORDS', 400_000),
};

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h === 0) return `${m} min`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const fmt = (n: number) => n.toLocaleString('en-US');

/** Reject a video before any transcript work is done. */
export function assertVideoLength(durationSeconds: number | undefined): void {
  if (!durationSeconds || durationSeconds <= LIMITS.maxVideoSeconds) return;
  throw new IngestError(
    'TOO_LONG',
    `This video is ${formatDuration(durationSeconds)} long, and Notestamp can study videos up to ${formatDuration(LIMITS.maxVideoSeconds)} as one source. ` +
      'Try a shorter video, or paste the transcript of just the part you want to study.',
    `duration ${durationSeconds}s > ${LIMITS.maxVideoSeconds}s`
  );
}

/** Reject text that is too long to study as one source. */
export function assertWordBudget(words: number, kind: 'transcript' | 'document'): void {
  const limit = kind === 'transcript' ? LIMITS.maxTranscriptWords : LIMITS.maxSourceWords;
  if (words <= limit) return;
  const message =
    kind === 'transcript'
      ? `This transcript is too long to study as one source (about ${fmt(words)} words; the limit is ${fmt(limit)}, roughly 6 hours of speech). ` +
        'Import a shorter video, or paste the part you want to study.'
      : `This document is too long to study as one source (about ${fmt(words)} words; the limit is ${fmt(limit)}). ` +
        'Split it into parts (for example by chapter) and import each one.';
  throw new IngestError('TOO_LONG', message, `${kind} words ${words} > ${limit}`);
}
