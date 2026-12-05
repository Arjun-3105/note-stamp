'use client';

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowUpRight, KeyRound, X } from 'lucide-react';

interface ApiKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: () => void;
  initialMessage?: string;
}

export function ApiKeyModal({ isOpen, onClose, onSaved, initialMessage }: ApiKeyModalProps) {
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [hasExistingOpenRouter, setHasExistingOpenRouter] = useState(false);
  const [hasExistingGemini, setHasExistingGemini] = useState(false);
  const [openRouterMasked, setOpenRouterMasked] = useState('');
  const [geminiMasked, setGeminiMasked] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingOr, setTestingOr] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(
    initialMessage ? { text: initialMessage, type: 'info' } : null
  );

  useEffect(() => {
    if (!isOpen) return;

    setLoading(true);
    fetch('/api/user/keys')
      .then(r => r.json())
      .then(data => {
        if (data.hasOpenRouterKey) {
          setHasExistingOpenRouter(true);
          setOpenRouterMasked(data.openRouterKeyMasked || '');
        }
        if (data.hasGeminiKey) {
          setHasExistingGemini(true);
          setGeminiMasked(data.geminiKeyMasked || '');
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [isOpen]);

  const testKey = async (provider: 'openrouter' | 'gemini') => {
    const key = provider === 'openrouter' ? openRouterKey.trim() : geminiKey.trim();
    if (!key) {
      setStatusMessage({
        text: `Please enter a ${provider === 'openrouter' ? 'OpenRouter' : 'Gemini'} API key to test.`,
        type: 'error',
      });
      return;
    }

    if (provider === 'openrouter') setTestingOr(true);
    else setTestingGemini(true);

    try {
      const res = await fetch('/api/user/keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: key }),
      });
      const data = await res.json();
      if (data.valid) {
        setStatusMessage({ text: `✓ ${data.message || 'Key is valid!'}`, type: 'success' });
      } else {
        setStatusMessage({ text: `✗ ${data.error || 'Key validation failed.'}`, type: 'error' });
      }
    } catch (e) {
      setStatusMessage({ text: 'Failed to test API key', type: 'error' });
    } finally {
      if (provider === 'openrouter') setTestingOr(false);
      else setTestingGemini(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);

    const payload: { openRouterApiKey?: string; geminiApiKey?: string } = {};
    if (openRouterKey.trim()) payload.openRouterApiKey = openRouterKey.trim();
    if (geminiKey.trim()) payload.geminiApiKey = geminiKey.trim();

    if (Object.keys(payload).length === 0 && !hasExistingOpenRouter && !hasExistingGemini) {
      setStatusMessage({ text: 'Please enter at least one API key (OpenRouter or Gemini).', type: 'error' });
      setSaving(false);
      return;
    }

    try {
      const res = await fetch('/api/user/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setStatusMessage({ text: '✓ API keys saved successfully! LearnLoop is now using your keys.', type: 'success' });
        setOpenRouterKey('');
        setGeminiKey('');
        setHasExistingOpenRouter(data.hasOpenRouterKey);
        setOpenRouterMasked(data.openRouterKeyMasked);
        setHasExistingGemini(data.hasGeminiKey);
        setGeminiMasked(data.geminiKeyMasked);

        if (onSaved) {
          setTimeout(() => {
            onSaved();
            onClose();
          }, 800);
        }
      } else {
        setStatusMessage({ text: data.error || 'Failed to save API keys.', type: 'error' });
      }
    } catch {
      setStatusMessage({ text: 'Network error saving API keys.', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (!confirm('Revert back to shared system AI? Your custom keys will be removed.')) return;
    setSaving(true);
    try {
      const res = await fetch('/api/user/keys', { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        setHasExistingOpenRouter(false);
        setHasExistingGemini(false);
        setOpenRouterMasked('');
        setGeminiMasked('');
        setStatusMessage({ text: 'Custom keys removed. Reverted to shared system AI.', type: 'info' });
      }
    } catch {
      setStatusMessage({ text: 'Failed to reset keys.', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const inputCls = 'input flex-1 font-mono';
  const testBtnCls = 'btn btn-secondary h-9 shrink-0';
  const getLinkCls = 'inline-flex items-center gap-0.5 text-xs text-accent-fg hover:underline';

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="overlay relative max-h-[90vh] w-full max-w-lg overflow-y-auto p-6 text-fg"
          >
            {/* Close button */}
            <button
              onClick={onClose}
              aria-label="Close"
              className="btn btn-ghost btn-icon btn-sm absolute top-4 right-4"
            >
              <X strokeWidth={1.75} />
            </button>

            {/* Header */}
            <div className="mb-5 flex items-start gap-3 pr-8">
              <div className="grid size-8 shrink-0 place-items-center rounded-sm border border-line bg-raised text-fg-2">
                <KeyRound className="size-4" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-fg">Add Your Own API Keys</h2>
                <p className="mt-0.5 text-[13px] text-fg-2">
                  Use your own OpenRouter or Google Gemini credits for unlimited AI learning.
                </p>
              </div>
            </div>

            {/* Quota Notice Banner */}
            <div className="mb-5 rounded-md border border-line bg-raised p-3 text-xs leading-relaxed text-fg-2">
              <strong className="font-medium text-fg">Why add your key?</strong> When shared system AI credits run out or hit quota limits, adding your own key ensures your mind maps, quizzes, and AI tutor continue working seamlessly.
            </div>

            {/* Status Feedback */}
            {statusMessage && (
              <div
                role="status"
                className={`mb-5 rounded-md border p-3 text-xs ${
                  statusMessage.type === 'success'
                    ? 'border-success/25 bg-success-soft text-success'
                    : statusMessage.type === 'error'
                    ? 'border-danger/25 bg-danger-soft text-danger'
                    : 'border-line-strong bg-raised text-fg-2'
                }`}
              >
                {statusMessage.text}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-5">
              {/* OpenRouter Key */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                    <span>OpenRouter API Key</span>
                    {hasExistingOpenRouter && (
                      <span className="chip chip-success font-mono">
                        Active: {openRouterMasked}
                      </span>
                    )}
                  </label>
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noreferrer"
                    className={getLinkCls}
                  >
                    Get OpenRouter Key <ArrowUpRight className="size-3" strokeWidth={1.75} />
                  </a>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder={hasExistingOpenRouter ? 'Enter new key to replace...' : 'sk-or-v1-...'}
                    value={openRouterKey}
                    onChange={e => setOpenRouterKey(e.target.value)}
                    className={inputCls}
                  />
                  {openRouterKey.trim() && (
                    <button
                      type="button"
                      onClick={() => testKey('openrouter')}
                      disabled={testingOr}
                      className={testBtnCls}
                    >
                      {testingOr ? 'Testing...' : 'Test'}
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-fg-3">
                  Supports Claude 3.5 Sonnet, DeepSeek V3, GPT-4o-mini, and Gemini models.
                </p>
              </div>

              {/* Google Gemini Key */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                    <span>Google Gemini API Key</span>
                    <span className="chip">
                      Free tier available
                    </span>
                    {hasExistingGemini && (
                      <span className="chip chip-success font-mono">
                        Active: {geminiMasked}
                      </span>
                    )}
                  </label>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className={getLinkCls}
                  >
                    Get Free Gemini Key <ArrowUpRight className="size-3" strokeWidth={1.75} />
                  </a>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    placeholder={hasExistingGemini ? 'Enter new key to replace...' : 'AIzaSy...'}
                    value={geminiKey}
                    onChange={e => setGeminiKey(e.target.value)}
                    className={inputCls}
                  />
                  {geminiKey.trim() && (
                    <button
                      type="button"
                      onClick={() => testKey('gemini')}
                      disabled={testingGemini}
                      className={testBtnCls}
                    >
                      {testingGemini ? 'Testing...' : 'Test'}
                    </button>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-fg-3">
                  100% free with Gemini Flash on Google AI Studio. Perfect emergency or primary key!
                </p>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between border-t border-line pt-4">
                {(hasExistingOpenRouter || hasExistingGemini) ? (
                  <button
                    type="button"
                    onClick={handleClear}
                    disabled={saving}
                    className="btn btn-ghost btn-sm text-danger hover:text-danger"
                  >
                    Clear custom keys
                  </button>
                ) : <div />}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="btn btn-ghost"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="btn btn-primary"
                  >
                    {saving ? 'Saving...' : 'Save Keys'}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
