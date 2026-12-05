'use client';

import { useState, useRef } from 'react';
import { FileText, Paperclip } from 'lucide-react';

interface UploadResult {
  solution: string;
  fileInfo: { name: string; size: number; type: string };
  sessionId: string;
}

interface ProblemUploadProps {
  contextId: string;
  onResult: (result: UploadResult) => void;
}

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const MAX_SIZE_MB = 5;

export function ProblemUpload({ contextId, onResult }: ProblemUploadProps) {
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const validateFile = (f: File): string | null => {
    if (!ALLOWED_TYPES.includes(f.type)) {
      return 'Only JPEG, PNG, WebP images and PDFs are supported.';
    }
    if (f.size > MAX_SIZE_MB * 1024 * 1024) {
      return `File too large — max ${MAX_SIZE_MB}MB.`;
    }
    return null;
  };

  const handleFile = (f: File) => {
    const err = validateFile(f);
    if (err) { setError(err); return; }
    setError(null);
    setFile(f);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) handleFile(dropped);
  };

  const handleSubmit = async () => {
    if (!file || loading) return;
    setLoading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('contextId', contextId);
      if (description.trim()) formData.append('description', description.trim());

      const res = await fetch('/api/ai/assistant/upload', { method: 'POST', body: formData });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Upload failed');
      }
      const result = await res.json();
      onResult(result);
      // Reset after success
      setFile(null);
      setDescription('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Drop zone */}
      <div
        onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileRef.current?.click()}
        className={`cursor-pointer rounded-lg border border-dashed p-6 text-center transition-colors flex flex-col items-center
          ${isDragging ? 'border-accent bg-accent-soft' : 'border-line-strong hover:bg-hover bg-surface'}`}
      >
        <input
          ref={fileRef}
          type="file"
          accept={ALLOWED_TYPES.join(',')}
          className="hidden"
          onChange={e => e.target.files?.[0] && handleFile(e.target.files[0])}
        />
        {file ? (
          <div className="flex flex-col items-center">
            <FileText className="size-4 text-fg-2 mb-2" strokeWidth={1.75} />
            <p className="text-sm font-medium text-fg">{file.name}</p>
            <p className="text-xs text-fg-3 mt-1 tabular-nums">{(file.size / 1024).toFixed(1)} KB</p>
          </div>
        ) : (
          <>
            <div className="empty-state-icon mb-2"><Paperclip className="size-4" strokeWidth={1.75} /></div>
            <p className="text-sm text-fg-2">Drop image or PDF here</p>
            <p className="text-xs text-fg-3 mt-1">JPEG, PNG, WebP, PDF · max {MAX_SIZE_MB}MB</p>
          </>
        )}
      </div>

      {/* Optional description */}
      {file && (
        <textarea
          value={description}
          onChange={e => setDescription(e.target.value)}
          placeholder="Describe the problem or what you need help with… (optional)"
          rows={2}
          className="input !resize-none"
        />
      )}

      {error && <p className="text-xs text-danger">{error}</p>}

      {file && (
        <button
          onClick={handleSubmit}
          disabled={loading}
          className="btn btn-primary w-full"
        >
          {loading ? 'Analyzing…' : 'Analyze problem'}
        </button>
      )}
    </div>
  );
}
