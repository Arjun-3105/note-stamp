/**
 * Typed ingestion failure. `message` is safe to show to the user; `detail`
 * is for logs only.
 */
export type IngestErrorCode =
  | 'INVALID_INPUT'
  | 'FORBIDDEN'
  | 'BLOCKED_URL'
  | 'FETCH_FAILED'
  | 'UNSUPPORTED_CONTENT'
  | 'TOO_LARGE'
  | 'TOO_LONG'
  | 'EMPTY_CONTENT'
  | 'NO_TRANSCRIPT'
  | 'VIDEO_UNAVAILABLE'
  | 'STORAGE_FAILED';

const STATUS: Record<IngestErrorCode, number> = {
  INVALID_INPUT: 400,
  FORBIDDEN: 403,
  BLOCKED_URL: 400,
  FETCH_FAILED: 502,
  UNSUPPORTED_CONTENT: 415,
  TOO_LARGE: 413,
  TOO_LONG: 413,
  EMPTY_CONTENT: 422,
  NO_TRANSCRIPT: 422,
  VIDEO_UNAVAILABLE: 422,
  STORAGE_FAILED: 500,
};

export class IngestError extends Error {
  readonly status: number;
  constructor(readonly code: IngestErrorCode, message: string, readonly detail?: string) {
    super(message);
    this.name = 'IngestError';
    this.status = STATUS[code];
  }
}

export function ingestErrorResponse(error: unknown): { body: Record<string, unknown>; status: number } {
  if (error instanceof IngestError) {
    if (error.detail) console.warn(`[ingest] ${error.code}: ${error.detail}`);
    return { body: { error: error.message, code: error.code }, status: error.status };
  }
  console.error('[ingest] unexpected error:', error);
  return { body: { error: 'Import failed. Please try again.', code: 'INTERNAL' }, status: 500 };
}
