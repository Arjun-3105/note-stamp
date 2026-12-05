'use client';

import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { SettingsTabs } from '@/components/settings/SettingsTabs';
import { ArrowUpRight, CircleAlert, CircleCheck, Info, Lock } from 'lucide-react';

export default function ApiKeysSettingsPage() {
  const [openRouterKey, setOpenRouterKey] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [hasExistingOpenRouter, setHasExistingOpenRouter] = useState(false);
  const [hasExistingGemini, setHasExistingGemini] = useState(false);
  const [openRouterMasked, setOpenRouterMasked] = useState('');
  const [geminiMasked, setGeminiMasked] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingOr, setTestingOr] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  const fetchKeys = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/user/keys');
      const data = await res.json();
      setHasExistingOpenRouter(data.hasOpenRouterKey);
      setOpenRouterMasked(data.openRouterKeyMasked || '');
      setHasExistingGemini(data.hasGeminiKey);
      setGeminiMasked(data.geminiKeyMasked || '');
    } catch {
      setStatusMessage({ text: 'Failed to load key settings', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchKeys();
  }, []);

  const handleTest = async (provider: 'openrouter' | 'gemini') => {
    const key = provider === 'openrouter' ? openRouterKey.trim() : geminiKey.trim();
    if (!key) {
      setStatusMessage({
        text: `Please enter a ${provider === 'openrouter' ? 'OpenRouter' : 'Google Gemini'} key to test.`,
        type: 'error',
      });
      return;
    }

    if (provider === 'openrouter') setTestingOr(true);
    else setTestingGemini(true);
    setStatusMessage(null);

    try {
      const res = await fetch('/api/user/keys/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: key }),
      });
      const data = await res.json();
      if (res.ok && data.valid) {
        setStatusMessage({ text: `✓ ${data.message || 'Key verified successfully!'}`, type: 'success' });
      } else {
        setStatusMessage({ text: `✗ ${data.error || 'Key validation failed.'}`, type: 'error' });
      }
    } catch {
      setStatusMessage({ text: 'Failed to test key due to network error.', type: 'error' });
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
      setStatusMessage({ text: 'Please enter at least one API key before saving.', type: 'error' });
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
        setStatusMessage({ text: '✓ API keys saved successfully! LearnLoop is now using your custom keys.', type: 'success' });
        setOpenRouterKey('');
        setGeminiKey('');
        setHasExistingOpenRouter(data.hasOpenRouterKey);
        setOpenRouterMasked(data.openRouterKeyMasked);
        setHasExistingGemini(data.hasGeminiKey);
        setGeminiMasked(data.geminiKeyMasked);
      } else {
        setStatusMessage({ text: data.error || 'Failed to save API keys.', type: 'error' });
      }
    } catch {
      setStatusMessage({ text: 'Failed to save keys due to network error.', type: 'error' });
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
        setStatusMessage({ text: 'Custom keys cleared. Reverted back to system defaults.', type: 'info' });
      }
    } catch {
      setStatusMessage({ text: 'Failed to clear custom keys.', type: 'error' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[300px] max-w-3xl items-center justify-center p-8">
        <div className="spinner" />
      </div>
    );
  }

  const isUsingCustom = hasExistingOpenRouter || hasExistingGemini;

  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <SettingsTabs />

      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mb-8">
        <h1 className="text-[22px] font-semibold tracking-tight text-fg">AI &amp; API Keys</h1>
        <p className="mt-1 text-sm text-fg-2">
          Provide your own OpenRouter or Google Gemini API key to avoid shared AI credit exhaustion.
        </p>
      </motion.div>

      {/* Routing status row */}
      <motion.section
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.05 }}
        className="flex flex-wrap items-center justify-between gap-4 border-y border-line py-5"
      >
        <div className="max-w-lg">
          <div className="flex items-center gap-2">
            <p className="text-sm font-medium text-fg">AI engine routing</p>
            <span className={`chip ${isUsingCustom ? 'chip-success' : ''}`}>
              {isUsingCustom ? 'Custom keys' : 'Shared quota'}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-fg-2">
            {isUsingCustom ? 'Using Your Custom API Keys' : 'Using Shared System AI Quota'}
            {' — '}
            {isUsingCustom
              ? 'Your requests are authenticated with your own provider credits directly.'
              : 'Free tier shared pool. If requests fail due to credit exhaustion, add your own keys below.'}
          </p>
        </div>
        {isUsingCustom && (
          <button
            onClick={handleClear}
            disabled={saving}
            className="btn btn-danger btn-sm"
          >
            Clear Custom Keys
          </button>
        )}
      </motion.section>

      {/* Status Alert Banner */}
      {statusMessage && (
        <div
          role="status"
          className={`mt-6 flex items-start gap-2.5 rounded-md border p-3 text-[13px] ${
            statusMessage.type === 'success'
              ? 'border-success/25 bg-success-soft text-success'
              : statusMessage.type === 'error'
              ? 'border-danger/25 bg-danger-soft text-danger'
              : 'border-line-strong bg-raised text-fg-2'
          }`}
        >
          {statusMessage.type === 'success' ? <CircleCheck className="mt-px size-4 shrink-0" strokeWidth={1.75} />
            : statusMessage.type === 'error' ? <CircleAlert className="mt-px size-4 shrink-0" strokeWidth={1.75} />
            : <Info className="mt-px size-4 shrink-0" strokeWidth={1.75} />}
          <span>{statusMessage.text.replace(/^[✓✗]\s*/, '')}</span>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSave}>
        {/* OpenRouter row */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.1 }}
          className="grid gap-4 border-b border-line py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] md:gap-8"
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium text-fg">OpenRouter API Key</h2>
              {hasExistingOpenRouter && (
                <span className="chip chip-success font-mono">
                  Active: {openRouterMasked}
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-fg-3">
              Gives access to Claude 3.5 Sonnet, DeepSeek V3/Flash, GPT-4o-mini, and top-tier models.
            </p>
            <a
              href="https://openrouter.ai/keys"
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline"
            >
              Get OpenRouter Key <ArrowUpRight className="size-3" strokeWidth={1.75} />
            </a>
          </div>

          <div className="flex gap-2 self-start">
            <input
              type="password"
              placeholder={hasExistingOpenRouter ? '•••••••• (leave blank to keep current key)' : 'sk-or-v1-...'}
              value={openRouterKey}
              onChange={e => setOpenRouterKey(e.target.value)}
              className="input flex-1 font-mono"
            />
            {openRouterKey.trim() && (
              <button
                type="button"
                onClick={() => handleTest('openrouter')}
                disabled={testingOr}
                className="btn btn-secondary h-9 shrink-0"
              >
                {testingOr ? 'Testing...' : 'Test Key'}
              </button>
            )}
          </div>
        </motion.div>

        {/* Google Gemini row */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.15 }}
          className="grid gap-4 border-b border-line py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] md:gap-8"
        >
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium text-fg">Google Gemini API Key</h2>
              <span className="chip">
                Free Tier Available
              </span>
              {hasExistingGemini && (
                <span className="chip chip-success font-mono">
                  Active: {geminiMasked}
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-fg-3">
              Direct access to Google Gemini 2.0 / 1.5 Flash. Fast, reliable, and completely free on Google AI Studio.
            </p>
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline"
            >
              Get Free Gemini Key <ArrowUpRight className="size-3" strokeWidth={1.75} />
            </a>
          </div>

          <div className="flex gap-2 self-start">
            <input
              type="password"
              placeholder={hasExistingGemini ? '•••••••• (leave blank to keep current key)' : 'AIzaSy...'}
              value={geminiKey}
              onChange={e => setGeminiKey(e.target.value)}
              className="input flex-1 font-mono"
            />
            {geminiKey.trim() && (
              <button
                type="button"
                onClick={() => handleTest('gemini')}
                disabled={testingGemini}
                className="btn btn-secondary h-9 shrink-0"
              >
                {testingGemini ? 'Testing...' : 'Test Key'}
              </button>
            )}
          </div>
        </motion.div>

        {/* Action button */}
        <div className="flex justify-end pt-6">
          <button
            type="submit"
            disabled={saving}
            className="btn btn-primary"
          >
            {saving ? 'Saving...' : 'Save API Keys'}
          </button>
        </div>
      </form>

      {/* Info Callout */}
      <div className="mt-10 flex gap-3 rounded-lg border border-line bg-surface p-4 text-[13px] text-fg-2">
        <Lock className="mt-0.5 size-4 shrink-0 text-fg-3" strokeWidth={1.75} />
        <div className="space-y-1">
          <p className="font-medium text-fg">Security &amp; Privacy</p>
          <p>
            Your keys are securely stored in your personal browser session cookies and are only sent to authenticate your AI requests (such as mind map generation, AI tutoring, and quiz creation).
          </p>
        </div>
      </div>
    </div>
  );
}
