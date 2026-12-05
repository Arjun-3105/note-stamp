'use client';

import React, { useRef, useImperativeHandle, forwardRef, useState, useEffect, useCallback, useMemo } from 'react';
import YouTube, { YouTubeEvent, YouTubePlayer } from 'react-youtube';
import { useProgress } from '@/hooks/useProgress';
import { formatCitationTime } from '@/lib/citations';
import { Check, ExternalLink, FileText, Globe, PenLine, Play } from 'lucide-react';

export interface SourceViewerProps {
  sourceId?: string;
  workspaceId?: string;
  sourceType: string;
  url?: string;
  title: string;
  checkpoints?: number[];
  onCheckpointReached?: (timestamp: number) => void;
}

export interface SourceViewerHandle {
  seekTo: (seconds: number) => void;
  getCurrentTime: () => Promise<number | null>;
  play: () => void;
  pause: () => void;
  goToPage: (page: number) => void;
  goToChunk: (chunkIndex: number) => void;
}

const CHUNK_BATCH_SIZE = 24;
const MAX_CHUNK_FETCH = 100;

function extractYouTubeId(url: string) {
  const match = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

interface ChunkItem {
  chunkIndex: number;
  text: string;
  pageStart?: number;
  pageEnd?: number;
  sectionTitle?: string;
  headingPath?: string[];
  startSeconds?: number;
  endSeconds?: number;
}

interface SourceContentPreview {
  textPreview?: string;
  totalPages?: number;
  currentPage?: number;
  page?: {
    pageNumber: number;
    text: string;
  } | null;
  hasStructuredPages?: boolean;
  needsReimport?: boolean;
  totalChunks?: number;
  chunks?: ChunkItem[];
  chunkCoverage?: {
    startPage?: number;
    endPage?: number;
  } | null;
}

export const SourceViewer = forwardRef<SourceViewerHandle, SourceViewerProps>(({ sourceId, workspaceId, sourceType, url, title, checkpoints, onCheckpointReached }, ref) => {
  const playerRef = useRef<YouTubePlayer | null>(null);
  const initializedSourceRef = useRef<string | null>(null);
  const [lastPassedCheckpoint, setLastPassedCheckpoint] = useState<number>(-1);
  const [contentPreview, setContentPreview] = useState<SourceContentPreview | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfTotalPages, setPdfTotalPages] = useState(0);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pageInput, setPageInput] = useState('1');
  const [chunkList, setChunkList] = useState<ChunkItem[]>([]);
  const [totalChunks, setTotalChunks] = useState(0);
  const [chunksLoading, setChunksLoading] = useState(false);

  const { completedChunks, completedPages, toggleChunk, togglePage, setTotals, progress } = useProgress(sourceId || '', workspaceId || '');

  const pendingSeekRef = useRef<number | null>(null);
  const pendingChunkRef = useRef<number | null>(null);
  const [highlightChunk, setHighlightChunk] = useState<number | null>(null);
  const [activeChunk, setActiveChunk] = useState<number | null>(null);
  const isPdf = sourceType === 'pdf';

  const seek = useCallback((seconds: number) => {
    const player = playerRef.current;
    if (!player) {
      pendingSeekRef.current = seconds;
      return;
    }
    player.seekTo(Math.max(0, seconds), true);
    player.playVideo();
  }, []);

  const goToPdfPage = useCallback((page: number) => {
    const target = Math.max(1, Math.floor(page));
    setPdfPage(target);
    setPageInput(String(target));
  }, []);

  /** Show a loaded chunk: seek the video, open its PDF page, or scroll to it. */
  const revealChunk = useCallback((chunk: ChunkItem) => {
    if (sourceType === 'youtube' && typeof chunk.startSeconds === 'number') seek(chunk.startSeconds);
    else if (isPdf && chunk.pageStart) goToPdfPage(chunk.pageStart);
    setHighlightChunk(chunk.chunkIndex);
    if (!isPdf) {
      requestAnimationFrame(() => {
        document.getElementById(`src-chunk-${sourceId}-${chunk.chunkIndex}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [sourceType, isPdf, seek, goToPdfPage, sourceId]);

  /** Load chunks up to (and a little past) `chunkIndex`, keeping the list contiguous. */
  const loadThrough = useCallback(async (chunkIndex: number) => {
    if (!sourceId) return;
    const offset = chunkList.length;
    const limit = Math.min(MAX_CHUNK_FETCH, Math.max(CHUNK_BATCH_SIZE, chunkIndex - offset + 4));
    try {
      const response = await fetch(`/api/sources/${sourceId}/content?chunkOffset=${offset}&chunkLimit=${limit}`);
      if (!response.ok) return;
      const data = await response.json() as SourceContentPreview;
      setTotalChunks(data.totalChunks ?? 0);
      const incoming = data.chunks ?? [];
      setChunkList(prev => {
        const seen = new Set(prev.map(c => c.chunkIndex));
        return [...prev, ...incoming.filter(c => !seen.has(c.chunkIndex))];
      });
    } catch {
      pendingChunkRef.current = null;
    }
  }, [sourceId, chunkList.length]);

  useImperativeHandle(ref, () => ({
    seekTo: seek,
    getCurrentTime: async () => {
      if (playerRef.current) {
        return playerRef.current.getCurrentTime();
      }
      return null;
    },
    play: () => {
      playerRef.current?.playVideo();
    },
    pause: () => {
      playerRef.current?.pauseVideo();
    },
    goToPage: goToPdfPage,
    goToChunk: (chunkIndex: number) => {
      const chunk = chunkList.find(c => c.chunkIndex === chunkIndex);
      if (chunk) {
        revealChunk(chunk);
        return;
      }
      pendingChunkRef.current = chunkIndex;
      void loadThrough(chunkIndex);
    },
  }), [seek, goToPdfPage, chunkList, revealChunk, loadThrough]);

  // Finish a goToChunk that had to load more chunks first.
  useEffect(() => {
    const target = pendingChunkRef.current;
    if (target === null) return;
    const chunk = chunkList.find(c => c.chunkIndex === target);
    if (chunk) {
      pendingChunkRef.current = null;
      revealChunk(chunk);
    }
  }, [chunkList, revealChunk]);

  // Fade the highlight after a moment.
  useEffect(() => {
    if (highlightChunk === null) return;
    const t = setTimeout(() => setHighlightChunk(null), 2500);
    return () => clearTimeout(t);
  }, [highlightChunk]);

  // Follow the video: mark the transcript passage that is playing.
  useEffect(() => {
    if (sourceType !== 'youtube' || chunkList.length === 0) return;
    const timed = chunkList.filter(c => typeof c.startSeconds === 'number');
    if (timed.length === 0) return;
    const interval = setInterval(async () => {
      const player = playerRef.current;
      if (!player || player.getPlayerState?.() !== 1) return;
      const t = await player.getCurrentTime();
      let current: number | null = null;
      for (const c of timed) {
        if ((c.startSeconds as number) <= t) current = c.chunkIndex;
        else break;
      }
      setActiveChunk(current);
    }, 1000);
    return () => clearInterval(interval);
  }, [sourceType, chunkList]);

  useEffect(() => {
    if (!checkpoints || checkpoints.length === 0) return;
    
    const interval = setInterval(async () => {
      if (playerRef.current && playerRef.current.getPlayerState() === 1) { // 1 is playing
        const time = await playerRef.current.getCurrentTime();
        if (time !== undefined && time !== null) {
          const reached = checkpoints.find(cp => Math.abs(time - cp) < 1 && cp > lastPassedCheckpoint);
          if (reached !== undefined) {
            playerRef.current.pauseVideo();
            setLastPassedCheckpoint(reached);
            if (onCheckpointReached) {
              onCheckpointReached(reached);
            }
          }
        }
      }
    }, 500);

    return () => clearInterval(interval);
  }, [checkpoints, lastPassedCheckpoint, onCheckpointReached]);

  const onReady = (event: YouTubeEvent) => {
    playerRef.current = event.target;
    if (pendingSeekRef.current !== null) {
      const seconds = pendingSeekRef.current;
      pendingSeekRef.current = null;
      event.target.seekTo(seconds, true);
    }
  };

  const loadSourceContent = useCallback(async (page = 1) => {
    if (!sourceId) return;

    const includeChunks = initializedSourceRef.current !== sourceId;
    setPdfLoading(true);
    setContentError(null);

    try {
      const params = new URLSearchParams();
      if (sourceType === 'pdf') params.set('page', String(page));
      params.set('chunkLimit', includeChunks ? String(CHUNK_BATCH_SIZE) : '0');

      const response = await fetch(`/api/sources/${sourceId}/content?${params.toString()}`);
      if (!response.ok) throw new Error('Preview unavailable');
      const data = await response.json() as SourceContentPreview;
      setContentPreview(data);
      setTotalChunks(data.totalChunks ?? 0);
      if (includeChunks) {
        setChunkList(data.chunks ?? []);
        initializedSourceRef.current = sourceId;
      }
      if (sourceType === 'pdf') {
        setPdfPage(data.currentPage ?? page);
        setPdfTotalPages(data.totalPages ?? 0);
        setPageInput(String(data.currentPage ?? page));
      }
    } catch (error) {
      setContentError(error instanceof Error ? error.message : 'Preview unavailable');
    } finally {
      setPdfLoading(false);
    }
  }, [sourceId, sourceType]);

  const loadMoreChunks = useCallback(async () => {
    if (!sourceId || chunksLoading) return;

    setChunksLoading(true);
    setContentError(null);

    try {
      const params = new URLSearchParams({
        chunkOffset: String(chunkList.length),
        chunkLimit: String(CHUNK_BATCH_SIZE),
      });
      const response = await fetch(`/api/sources/${sourceId}/content?${params.toString()}`);
      if (!response.ok) throw new Error('Could not load more chunks');
      const data = await response.json() as SourceContentPreview;
      setTotalChunks(data.totalChunks ?? 0);
      const incoming = data.chunks ?? [];
      setChunkList(prev => {
        const seen = new Set(prev.map(chunk => chunk.chunkIndex));
        return [...prev, ...incoming.filter(chunk => !seen.has(chunk.chunkIndex))];
      });
    } catch (error) {
      setContentError(error instanceof Error ? error.message : 'Could not load more chunks');
    } finally {
      setChunksLoading(false);
    }
  }, [sourceId, sourceType, chunksLoading, chunkList.length]);

  useEffect(() => {
    setPdfPage(1);
    setPageInput('1');
    setChunkList([]);
    setTotalChunks(0);
    initializedSourceRef.current = null;
  }, [sourceId]);

  // sync totals to progress store
  useEffect(() => {
    if (!workspaceId || !sourceId) return;
    const patch: Record<string, number> = {};
    if (totalChunks) patch.totalChunks = totalChunks;
    if (pdfTotalPages) patch.totalPages = pdfTotalPages;
    if (Object.keys(patch).length) setTotals(patch);
  }, [totalChunks, pdfTotalPages, workspaceId, sourceId, setTotals]);

  useEffect(() => {
    if (!sourceId) return;
    if (sourceType !== 'pdf' && initializedSourceRef.current === sourceId) return;
    loadSourceContent(sourceType === 'pdf' ? pdfPage : 1);
  }, [sourceId, sourceType, pdfPage, loadSourceContent]);

  const loadedEndPage = useMemo(() => {
    let end = 0;
    for (const chunk of chunkList) {
      if (typeof chunk.pageEnd === 'number') end = Math.max(end, chunk.pageEnd);
      else if (typeof chunk.pageStart === 'number') end = Math.max(end, chunk.pageStart);
    }
    return end || null;
  }, [chunkList]);

  const hasMoreChunks = totalChunks > chunkList.length;
  const remainingChunks = Math.max(0, totalChunks - chunkList.length);
  const nextBatchSize = Math.min(CHUNK_BATCH_SIZE, remainingChunks);
  const passedLoadedChunks = Boolean(
    sourceType === 'pdf' &&
    loadedEndPage !== null &&
    pdfPage > loadedEndPage &&
    hasMoreChunks
  );

  if (sourceType === 'youtube' && url) {
    const videoId = extractYouTubeId(url);
    if (videoId) {
      return (
        <div className="w-full h-full flex flex-col bg-black relative group">
          <div className="w-full aspect-video shrink-0 bg-black">
            <YouTube
              videoId={videoId}
              onReady={onReady}
              opts={{
                height: '100%',
                width: '100%',
                playerVars: {
                  autoplay: 0,
                  rel: 0,
                  modestbranding: 1,
                  color: 'white',
                },
              }}
              className="w-full h-full [&>iframe]:w-full [&>iframe]:h-full"
            />
          </div>

          {sourceId && (
            <div className="flex-1 min-h-0 flex flex-col bg-canvas">
              <div className="h-11 px-4 flex items-center justify-between shrink-0 border-b border-line">
                <p className="text-sm font-medium text-fg">Transcript</p>
                {totalChunks > 0 && (
                  <span className="text-xs text-fg-3 tabular-nums">{chunkList.length}/{totalChunks} passages</span>
                )}
              </div>
              <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1.5">
                {!contentPreview && !contentError && (
                  <div className="flex items-center gap-2 px-1 text-xs text-fg-3"><span className="spinner" />Loading transcript…</div>
                )}
                {contentError && <p className="text-xs text-danger px-1">{contentError}</p>}
                {contentPreview && chunkList.length === 0 && !contentError && (
                  <p className="text-xs text-fg-2 px-1">No transcript is available for this video yet.</p>
                )}
                {chunkList.map(chunk => {
                  const isActive = activeChunk === chunk.chunkIndex;
                  const isHighlighted = highlightChunk === chunk.chunkIndex;
                  const isDone = completedChunks.includes(chunk.chunkIndex);
                  const timed = typeof chunk.startSeconds === 'number';
                  return (
                    <section
                      key={chunk.chunkIndex}
                      id={`src-chunk-${sourceId}-${chunk.chunkIndex}`}
                      className="rounded-md p-3 transition-colors"
                      style={{
                        background: isHighlighted ? 'var(--color-accent-soft)' : isActive ? 'var(--color-raised)' : 'transparent',
                        border: `1px solid ${isHighlighted ? 'var(--color-accent)' : isActive ? 'var(--color-line-strong)' : 'transparent'}`,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <button
                          type="button"
                          disabled={!timed}
                          onClick={() => timed && seek(chunk.startSeconds as number)}
                          className={`chip tabular-nums disabled:cursor-default ${timed ? 'chip-accent hover:bg-accent/20 transition-colors' : ''}`}
                          title={timed ? 'Play from here' : undefined}
                        >
                          {timed ? <><Play className="size-2.5" strokeWidth={2} fill="currentColor" />{formatCitationTime(chunk.startSeconds as number)}</> : `Part ${chunk.chunkIndex + 1}`}
                        </button>
                        {chunk.sectionTitle && <span className="text-xs text-fg-3 truncate flex-1">{chunk.sectionTitle}</span>}
                        {workspaceId && (
                          <button
                            onClick={() => toggleChunk(chunk.chunkIndex)}
                            className={`chip shrink-0 transition-colors ${isDone ? 'chip-success' : 'hover:text-fg hover:border-line-strong'}`}
                          >
                            {isDone ? <><Check className="size-3" strokeWidth={2} />Done</> : 'Mark done'}
                          </button>
                        )}
                      </div>
                      <p
                        className={`text-[13px] leading-6 text-fg-2 whitespace-pre-wrap ${timed ? 'cursor-pointer hover:text-fg transition-colors' : ''}`}
                        onClick={() => timed && seek(chunk.startSeconds as number)}
                      >
                        {chunk.text}
                      </p>
                    </section>
                  );
                })}
                {hasMoreChunks && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={loadMoreChunks}
                      disabled={chunksLoading}
                      className="btn btn-secondary btn-sm"
                    >
                      {chunksLoading ? 'Loading…' : `Load more (${remainingChunks} remaining)`}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      );
    }
  }

  if ((sourceType === 'pdf' || sourceType === 'url' || sourceType === 'text') && sourceId) {

    return (
      <div className="w-full h-full overflow-y-auto px-5 pb-5 bg-canvas">
        <div className="max-w-3xl mx-auto space-y-4">
          <div className="sticky top-0 z-10 pt-5 pb-3 space-y-3 bg-canvas border-b border-line">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-medium text-fg-3">
                {sourceType === 'pdf' ? <FileText className="size-3.5" strokeWidth={1.75} /> : sourceType === 'url' ? <Globe className="size-3.5" strokeWidth={1.75} /> : <PenLine className="size-3.5" strokeWidth={1.75} />}
                {sourceType === 'pdf' ? 'PDF reader' : sourceType === 'url' ? 'Article preview' : 'Source preview'}
              </p>
              <h2 className="text-lg font-semibold tracking-tight text-fg mt-1">{title}</h2>
              {url && (
                <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-accent-fg hover:underline">
                  Open original <ExternalLink className="size-3" strokeWidth={1.75} />
                </a>
              )}
            </div>

            {/* Chunk/Page progress header */}
            {(totalChunks > 0 || pdfTotalPages > 0) && workspaceId && (
              <div className="rounded-md px-3 py-2.5 flex items-center gap-3 flex-wrap bg-surface border border-line">
                <span className="text-xs font-medium text-fg-2">Progress</span>
                {totalChunks > 0 && (
                  <span className={`chip tabular-nums ${completedChunks.length >= totalChunks ? 'chip-success' : ''}`}>
                    Chunks {completedChunks.length}/{totalChunks} {completedChunks.length >= totalChunks ? <Check className="size-3" strokeWidth={2} /> : ''}
                  </span>
                )}
                {pdfTotalPages > 0 && (
                  <span className={`chip tabular-nums ${completedPages.length >= pdfTotalPages ? 'chip-success' : ''}`}>
                    Pages {completedPages.length}/{pdfTotalPages}
                  </span>
                )}
                <div className="flex-1 min-w-[80px] progress-track">
                  <div className="progress-fill" style={{ width: `${totalChunks ? Math.round((completedChunks.length/totalChunks)*100) : pdfTotalPages ? Math.round((completedPages.length/pdfTotalPages)*100) : 0}%` }} />
                </div>
              </div>
            )}

            {isPdf && pdfTotalPages > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={pdfPage <= 1 || pdfLoading}
                  onClick={() => setPdfPage(current => Math.max(1, current - 1))}
                  className="btn btn-secondary btn-sm"
                >
                  Previous
                </button>
                <span className="text-xs text-fg-2 tabular-nums">
                  Page {pdfPage} of {pdfTotalPages}
                </span>
                <button
                  type="button"
                  disabled={pdfPage >= pdfTotalPages || pdfLoading}
                  onClick={() => setPdfPage(current => Math.min(pdfTotalPages, current + 1))}
                  className="btn btn-secondary btn-sm"
                >
                  Next
                </button>
                <form
                  className="flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const parsed = Number.parseInt(pageInput, 10);
                    if (!Number.isFinite(parsed)) return;
                    setPdfPage(Math.min(Math.max(parsed, 1), pdfTotalPages));
                  }}
                >
                  <input
                    value={pageInput}
                    onChange={(event) => setPageInput(event.target.value)}
                    className="input !w-16 !h-7 !px-2 !text-xs tabular-nums"
                    aria-label="Jump to page"
                  />
                  <button
                    type="submit"
                    disabled={pdfLoading}
                    className="btn btn-secondary btn-sm"
                  >
                    Go
                  </button>
                </form>
              </div>
            )}
            {totalChunks > 0 && (
              <div
                className="flex items-center justify-between gap-2 flex-wrap rounded-md px-3 py-2 bg-surface border border-line"
              >
                <p className="text-xs text-fg-3 tabular-nums">
                  {sourceType === 'pdf' ? (
                    <>
                      {'Chunked through page '}
                      <span className="font-semibold text-fg">{loadedEndPage ?? '—'}</span>
                      {pdfTotalPages > 0 ? ` of ${pdfTotalPages}` : ''}
                      {` · ${chunkList.length}/${totalChunks} chunks loaded`}
                    </>
                  ) : (
                    <>
                      {`${chunkList.length} of ${totalChunks} chunks loaded`}
                      {loadedEndPage !== null ? ` · through page ${loadedEndPage}` : ''}
                    </>
                  )}
                </p>
                {hasMoreChunks ? (
                  <button
                    type="button"
                    onClick={loadMoreChunks}
                    disabled={chunksLoading || pdfLoading}
                    className="btn btn-secondary btn-sm"
                  >
                    {chunksLoading ? 'Loading…' : `Load next ${nextBatchSize} chunks`}
                  </button>
                ) : (
                  <span className="text-xs text-fg-3">All chunks loaded</span>
                )}
              </div>
            )}

            {passedLoadedChunks && (
              <div
                className="flex items-center justify-between gap-3 flex-wrap rounded-md px-3 py-2 bg-warn-soft border border-warn/30"
              >
                <p className="text-xs text-warn">
                  You&apos;re past the loaded preview chunks (loaded through page {loadedEndPage}).
                </p>
                <button
                  type="button"
                  onClick={loadMoreChunks}
                  disabled={chunksLoading}
                  className="btn btn-sm bg-raised border-warn/30 text-warn hover:bg-hover"
                >
                  {chunksLoading ? 'Loading…' : `Load next ${nextBatchSize} chunks`}
                </button>
              </div>
            )}
          </div>

          {!contentPreview && !contentError && (
            <div className="flex items-center gap-2 text-sm text-fg-3"><span className="spinner" />Loading source preview…</div>
          )}

          {contentError && (
            <p className="text-sm text-danger">{contentError}</p>
          )}

          {contentPreview?.needsReimport && (
            <p className="text-sm text-warn">
              Re-import this PDF to enable full page-by-page reading and cleaner formatting.
            </p>
          )}

          {isPdf && contentPreview?.page?.text && (
            <section
              className="rounded-lg p-5 bg-surface"
              style={{ border: `1px solid ${workspaceId && completedPages.includes(contentPreview.page.pageNumber) ? 'rgb(76 183 130 / 0.3)' : 'var(--color-line)'}` }}
            >
              <div className="flex items-center justify-between mb-4">
                <p className="text-xs font-medium text-fg-3 tabular-nums">
                  Page {contentPreview.page.pageNumber}
                </p>
                {workspaceId && (
                  <button
                    onClick={() => togglePage(contentPreview.page!.pageNumber)}
                    className={`chip transition-colors ${completedPages.includes(contentPreview.page.pageNumber) ? 'chip-success' : 'hover:text-fg hover:border-line-strong'}`}
                  >
                    {completedPages.includes(contentPreview.page.pageNumber) ? <><Check className="size-3" strokeWidth={2} />Completed</> : 'Mark done'}
                  </button>
                )}
              </div>
              <div className="text-sm leading-7 text-fg whitespace-pre-wrap space-y-4">
                {contentPreview.page.text.split(/\n\n+/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            </section>
          )}

          {!isPdf && chunkList.length > 0 ? (
            <div className="space-y-3">
              {chunkList.map(chunk => {
                const isDone = completedChunks.includes(chunk.chunkIndex);
                return (
                  <section
                    key={chunk.chunkIndex}
                    id={`src-chunk-${sourceId}-${chunk.chunkIndex}`}
                    className="rounded-lg p-4 transition-colors scroll-mt-48"
                    style={{
                      background: highlightChunk === chunk.chunkIndex ? 'var(--color-accent-soft)' : 'var(--color-surface)',
                      border: `1px solid ${highlightChunk === chunk.chunkIndex ? 'var(--color-accent)' : isDone ? 'rgb(76 183 130 / 0.3)' : 'var(--color-line)'}`,
                    }}
                  >
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <div className="space-y-1">
                        {chunk.headingPath && chunk.headingPath.length > 1 ? (
                          <p className="text-xs text-fg-2">{chunk.headingPath.join(' › ')}</p>
                        ) : chunk.sectionTitle ? (
                          <p className="text-xs text-fg-2">{chunk.sectionTitle}</p>
                        ) : null}
                        <p className="text-xs font-medium text-fg-3 tabular-nums">
                          {chunk.pageStart ? `Page ${chunk.pageStart}${chunk.pageEnd && chunk.pageEnd !== chunk.pageStart ? `-${chunk.pageEnd}` : ''}` : `Chunk ${chunk.chunkIndex + 1}`}
                        </p>
                      </div>
                      {workspaceId && (
                        <button
                          onClick={() => toggleChunk(chunk.chunkIndex)}
                          className={`chip shrink-0 transition-colors ${isDone ? 'chip-success' : 'hover:text-fg hover:border-line-strong'}`}
                        >
                          {isDone ? <><Check className="size-3" strokeWidth={2} />Done</> : 'Mark done'}
                        </button>
                      )}
                    </div>
                    <div className="text-sm leading-7 text-fg whitespace-pre-wrap space-y-3">
                      {chunk.text.split(/\n\n+/).map((paragraph, index) => (
                        <p key={index}>{paragraph}</p>
                      ))}
                    </div>
                  </section>
                );
              })}
              {hasMoreChunks && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={loadMoreChunks}
                    disabled={chunksLoading}
                    className="btn btn-secondary btn-sm"
                  >
                    {chunksLoading
                      ? 'Loading…'
                      : `Load next ${nextBatchSize} chunks (${remainingChunks} remaining)`}
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {!isPdf && chunkList.length === 0 && contentPreview?.textPreview ? (
            <div className="text-sm leading-7 text-fg whitespace-pre-wrap space-y-3">
              {contentPreview.textPreview.split(/\n\n+/).map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-full h-full flex items-center justify-center p-10 text-center bg-canvas"
    >
      <div className="flex flex-col items-center">
        <div className="empty-state-icon mb-3">
          {sourceType === 'pdf' ? <FileText className="size-4" strokeWidth={1.75} /> : sourceType === 'url' ? <Globe className="size-4" strokeWidth={1.75} /> : <PenLine className="size-4" strokeWidth={1.75} />}
        </div>
        <p className="text-sm text-fg-2 mb-1 font-medium">{title}</p>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-accent-fg hover:underline mt-2"
          >
            Open original <ExternalLink className="size-3" strokeWidth={1.75} />
          </a>
        )}
      </div>
    </div>
  );
});

SourceViewer.displayName = 'SourceViewer';
