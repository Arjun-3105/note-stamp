"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, CircleAlert, CircleCheck, FileText, Link as LinkIcon, Play, Type, Upload } from "lucide-react";

type IngestType = "youtube" | "pdf" | "url" | "text";

/** Error carrying the server's machine-readable `code`. */
class ImportError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

const SOURCE_TYPES: { id: IngestType; label: string; icon: React.ReactNode; desc: string }[] = [
  { id: "youtube", label: "YouTube Video", desc: "Import lectures, tutorials, or podcasts", icon: <Play className="size-4" strokeWidth={1.75} /> },
  { id: "pdf",     label: "PDF Document",  desc: "Upload books, papers, or slides",         icon: <FileText className="size-4" strokeWidth={1.75} /> },
  { id: "url",     label: "Web Article",   desc: "Scrape blogs, wikis, or news",            icon: <LinkIcon className="size-4" strokeWidth={1.75} /> },
  { id: "text",    label: "Raw Text",      desc: "Paste notes or markdown directly",        icon: <Type className="size-4" strokeWidth={1.75} /> },
];

export default function ImportPage() {
  const router = useRouter();
  const [ingestType, setIngestType] = useState<IngestType>("youtube");
  const [workspaceId, setWorkspaceId] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // Workspace auto-created by a previous attempt, reused on retry so a failed
  // import does not leave a trail of empty workspaces.
  const [autoWorkspaceId, setAutoWorkspaceId] = useState<string | null>(null);
  const [youtubeTranscript, setYoutubeTranscript] = useState("");
  const [showTranscriptBox, setShowTranscriptBox] = useState(false);

  const [youtubeUrl, setYoutubeUrl]   = useState("");
  const [pdfFile, setPdfFile]         = useState<File | null>(null);
  const [webUrl, setWebUrl]           = useState("");
  const [textContent, setTextContent] = useState("");
  const [textTitle, setTextTitle]     = useState("");

  const executeImport = async (targetWorkspaceId: string) => {
    let response: Response;
    if (ingestType === "youtube") {
      response = await fetch("/api/ingest/youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          videoUrl: youtubeUrl,
          workspaceId: targetWorkspaceId,
          ...(youtubeTranscript.trim() ? { transcript: youtubeTranscript } : {}),
        }),
      });
    } else if (ingestType === "pdf") {
      const fd = new FormData();
      fd.append("file", pdfFile!);
      fd.append("workspaceId", targetWorkspaceId);
      response = await fetch("/api/ingest/pdf", { method: "POST", body: fd });
    } else if (ingestType === "url") {
      response = await fetch("/api/ingest/url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: webUrl, workspaceId: targetWorkspaceId }),
      });
    } else {
      response = await fetch("/api/ingest/text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: textTitle, text: textContent, workspaceId: targetWorkspaceId }),
      });
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if ((data.code === "NO_TRANSCRIPT" || data.code === "TOO_LONG") && ingestType === "youtube") setShowTranscriptBox(true);
      throw new ImportError(data.error || `Import failed (${response.status})`, data.code);
    }
    return data;
  };

  const onImported = (data: { sourceId?: string; message?: string; deduplicated?: boolean }, targetWorkspaceId: string) => {
    setSuccessMessage(
      data.deduplicated
        ? `${data.message || "This content is already in the workspace."} Opening it…`
        : "Import complete! Redirecting to your workspace…"
    );
    setSuccess(true);
    setTimeout(() => {
      router.push(data.sourceId ? `/learn/${targetWorkspaceId}/${data.sourceId}` : `/workspace/${targetWorkspaceId}`);
    }, 800);
  };

  const submitToExistingWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId.trim()) { setError("Please enter a workspace ID, or click 'Create new workspace' instead."); return; }
    
    setLoading(true); setError(null);
    try {
      const data = await executeImport(workspaceId.trim());
      onImported(data, workspaceId.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  };

  const handleCreateAndImport = async () => {
    // Pre-validation
    if (ingestType === 'youtube' && !youtubeUrl) { setError("Please provide a YouTube URL first"); return; }
    if (ingestType === 'pdf' && !pdfFile) { setError("Please select a PDF first"); return; }
    if (ingestType === 'url' && !webUrl) { setError("Please provide an Article URL first"); return; }
    if (ingestType === 'text' && (!textTitle || !textContent)) { setError("Please provide title and content first"); return; }

    setLoading(true); setError(null);
    try {
      // 1. Create a new workspace dynamically
      let wsTitle = "New Workspace";
      if (ingestType === 'youtube') wsTitle = "YouTube Import";
      if (ingestType === 'pdf') wsTitle = pdfFile?.name || "PDF Import";
      if (ingestType === 'url') wsTitle = "Web Article Import";
      if (ingestType === 'text') wsTitle = textTitle;

      let newWorkspaceId = autoWorkspaceId;
      if (!newWorkspaceId) {
        const wsRes = await fetch("/api/workspaces/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: wsTitle, description: "Auto-generated workspace from import" }),
        });
        const wsData = await wsRes.json();
        if (!wsRes.ok) throw new Error(wsData.error || "Failed to create workspace");
        newWorkspaceId = wsData.$id as string;
        setAutoWorkspaceId(newWorkspaceId);
        setWorkspaceId(newWorkspaceId);
      }

      // 2. Import into the new workspace
      const data = await executeImport(newWorkspaceId);
      onImported(data, newWorkspaceId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setLoading(false);
    }
  };

  const activeSource = SOURCE_TYPES.find(s => s.id === ingestType)!;

  return (
    <div className="flex-1 overflow-y-auto" style={{ minHeight: '100%' }}>
      <div className="max-w-3xl mx-auto px-6 py-8 lg:px-10 lg:py-10">

        {/* Header */}
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mb-8">
          <h1 className="text-[22px] font-semibold tracking-tight text-fg">Add Content</h1>
          <p className="text-sm text-fg-2 mt-1 max-w-2xl">
            Import your learning material to a workspace. We'll instantly process it into flashcards, study plans, and an interactive AI tutor.
          </p>
        </motion.div>

        {/* Success & Error Banners */}
        <div>
          <AnimatePresence>
            {success && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="rounded-md px-4 py-3 flex items-center gap-2.5 mb-6 bg-success-soft border border-success/25"
              >
                <CircleCheck className="size-4 shrink-0 text-success" strokeWidth={1.75} />
                <span className="text-sm text-success">{successMessage || "Import complete! Redirecting to your workspace…"}</span>
              </motion.div>
            )}
            {error && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="rounded-md px-4 py-3 flex items-center gap-2.5 mb-6 bg-danger-soft border border-danger/25"
              >
                <CircleAlert className="size-4 shrink-0 text-danger" strokeWidth={1.75} />
                <span className="text-sm text-danger">{error}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Source Selection */}
        <div className="mb-6">
          <h3 className="text-sm font-semibold text-fg mb-3">Select source</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {SOURCE_TYPES.map(st => {
              const active = ingestType === st.id;
              return (
                <button
                  key={st.id}
                  onClick={() => { setIngestType(st.id); setError(null); setShowTranscriptBox(false); }}
                  aria-pressed={active}
                  className={`flex flex-col items-start gap-2 p-3 rounded-md border text-left w-full transition-colors ${
                    active
                      ? 'border-accent bg-accent-soft'
                      : 'border-line bg-surface hover:bg-hover hover:border-line-strong'
                  }`}
                >
                  <span className={active ? 'text-accent-fg' : 'text-fg-2'}>
                    {st.icon}
                  </span>
                  <div>
                    <div className="text-[13px] font-medium text-fg">
                      {st.label}
                    </div>
                    <div className="text-xs text-fg-3 mt-0.5">
                      {st.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Configuration Form */}
        <div className="w-full min-w-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={ingestType}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              className="bg-surface rounded-lg border border-line overflow-hidden"
            >
              {/* Form Header */}
              <div className="px-5 py-4 border-b border-line flex items-center gap-3">
                <div className="size-8 rounded-sm bg-raised border border-line text-fg-2 flex items-center justify-center shrink-0">
                  {activeSource.icon}
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-fg">
                    {activeSource.label} Configuration
                  </h2>
                  <p className="text-xs text-fg-3 mt-0.5">
                    Provide the details below to start processing.
                  </p>
                </div>
              </div>

              <form onSubmit={submitToExistingWorkspace} className="p-5 flex flex-col gap-6">

                {/* Dynamic Fields */}
                <div>
                  {ingestType === "youtube" && (
                    <div>
                      <label className="block text-[13px] font-medium text-fg-2 mb-1.5">
                        Video URL
                      </label>
                      <input 
                        type="url" 
                        placeholder="https://youtube.com/watch?v=..." 
                        value={youtubeUrl} 
                        onChange={e => setYoutubeUrl(e.target.value)}
                        className="input"
                      />
                      <p className="text-xs text-fg-3 mt-1.5">
                        We use the video&apos;s captions (with chapters and timestamps). No captions? Paste the transcript below.
                      </p>
                      {!showTranscriptBox && (
                        <button
                          type="button"
                          onClick={() => setShowTranscriptBox(true)}
                          className="text-xs font-medium mt-2 text-accent-fg hover:underline underline-offset-2"
                        >
                          Paste a transcript instead
                        </button>
                      )}
                      {showTranscriptBox && (
                        <div className="mt-5">
                          <label className="block text-[13px] font-medium text-fg-2 mb-1">
                            Paste transcript <span className="font-normal text-fg-3">(optional)</span>
                          </label>
                          <p className="text-xs text-fg-3 mb-2">
                            On YouTube, open the video&apos;s description, click &quot;Show transcript&quot;, then select all of it and copy. Timestamps are kept, so answers can link to the exact moment.
                          </p>
                          <textarea
                            placeholder={"0:00\nWelcome to the course…\n0:12\nToday we will cover…"}
                            value={youtubeTranscript}
                            onChange={e => setYoutubeTranscript(e.target.value)}
                            rows={8}
                            className="input"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {ingestType === "pdf" && (
                    <div>
                      <label className="block text-[13px] font-medium text-fg-2 mb-1.5">
                        Select Document
                      </label>
                      <div className="relative border border-dashed border-line-strong rounded-md p-8 text-center bg-raised hover:bg-hover transition-colors">
                        <input
                          type="file"
                          accept=".pdf"
                          onChange={e => setPdfFile(e.target.files?.[0] || null)}
                          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        />
                        <div className="size-9 rounded-md bg-surface border border-line flex items-center justify-center mx-auto mb-3 text-fg-2">
                          <Upload className="size-4" strokeWidth={1.75} />
                        </div>
                        <p className={`text-sm font-medium ${pdfFile ? 'text-accent-fg' : 'text-fg'}`}>
                          {pdfFile ? pdfFile.name : "Click to select or drag and drop"}
                        </p>
                        <p className="text-xs text-fg-3 mt-1">PDFs with selectable text, up to 25 MB</p>
                      </div>
                    </div>
                  )}

                  {ingestType === "url" && (
                    <div>
                      <label className="block text-[13px] font-medium text-fg-2 mb-1.5">
                        Article URL
                      </label>
                      <input 
                        type="url" 
                        placeholder="https://example.com/article" 
                        value={webUrl} 
                        onChange={e => setWebUrl(e.target.value)}
                        className="input"
                      />
                      <p className="text-xs text-fg-3 mt-1.5">
                        Articles, docs pages, blog posts, PDF links, arXiv papers and GitHub markdown files.
                      </p>
                    </div>
                  )}

                  {ingestType === "text" && (
                    <div className="flex flex-col gap-4">
                      <div>
                        <label className="block text-[13px] font-medium text-fg-2 mb-1.5">Title</label>
                        <input 
                          type="text" 
                          placeholder="e.g. Biology Notes Chapter 4" 
                          value={textTitle} 
                          onChange={e => setTextTitle(e.target.value)}
                          className="input"
                        />
                      </div>
                      <div>
                        <label className="block text-[13px] font-medium text-fg-2 mb-1.5">Content</label>
                        <textarea
                          placeholder="Paste your raw text, transcript, or markdown here..."
                          value={textContent}
                          onChange={e => setTextContent(e.target.value)}
                          rows={8}
                          className="input"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="h-px w-full bg-line" />

                {/* Action Buttons */}
                <div className="flex flex-col gap-4">
                  {/* Primary Flow: Create & Import */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-[13px] font-medium text-fg-2">
                        Create & Import (Recommended)
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={handleCreateAndImport}
                      disabled={loading}
                      className="btn btn-primary btn-lg w-full"
                    >
                      {loading ? (
                        <>
                          <span className="spinner" />
                          Processing...
                        </>
                      ) : (
                        <>
                          Auto-Create Workspace & Import
                          <ArrowRight strokeWidth={1.75} />
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center gap-3 my-1">
                    <div className="h-px flex-1 bg-line" />
                    <span className="text-xs text-fg-3">or</span>
                    <div className="h-px flex-1 bg-line" />
                  </div>

                  {/* Secondary Flow: Add to Existing Workspace */}
                  <div>
                    <label className="block text-[13px] font-medium text-fg-2 mb-1.5">
                      Add to Existing Workspace
                    </label>
                    <div className="flex items-stretch gap-2">
                      <input
                        type="text"
                        placeholder="Paste Workspace ID"
                        value={workspaceId}
                        onChange={e => setWorkspaceId(e.target.value)}
                        className="input flex-1"
                      />
                      <button
                        type="submit"
                        disabled={loading}
                        className="btn btn-secondary shrink-0"
                        style={{ height: 36 }}
                      >
                        Import
                      </button>
                    </div>
                  </div>
                </div>

              </form>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
