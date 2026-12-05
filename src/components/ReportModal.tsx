"use client";

import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useInView } from "framer-motion";
import { ArrowRight, Check, X } from "lucide-react";

/* ─── types ──────────────────────────────────────────────────────────── */
type ChecklistItem = { requirement: string; met: boolean; comment: string };
type Assessment = {
  score: number; passed: boolean;
  checklist: ChecklistItem[];
  strengths: string[]; gaps: string[];
  nextTopic: string; overallFeedback: string;
};

interface Props {
  open: boolean;
  onClose: () => void;
  result: Assessment;
  topic?: string;
  onMint?: () => void;
}

/* ─── count-up hook ─────────────────────────────────────────────────── */
function useCountUp(target: number, duration = 1400, enabled = true) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    setCount(0);
    const start = Date.now();
    const timer = setInterval(() => {
      const p = Math.min((Date.now() - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      setCount(Math.round(target * eased));
      if (p >= 1) clearInterval(timer);
    }, 16);
    return () => clearInterval(timer);
  }, [target, duration, enabled]);
  return count;
}

/* ─── animated donut ─────────────────────────────────────────────────── */
function ScoreDonut({ score, passed, active }: { score: number; passed: boolean; active: boolean }) {
  const R = 72;
  const C = 2 * Math.PI * R;
  const displayScore = useCountUp(score, 1400, active);
  const color = passed ? "var(--color-success)" : "var(--color-danger)";

  return (
    <div className="relative mx-auto" style={{ width: 180, height: 180 }}>
      <svg width="180" height="180" viewBox="0 0 180 180" className="-rotate-90 absolute inset-0">
        {/* track */}
        <circle cx="90" cy="90" r={R} fill="none" stroke="rgb(255 255 255 / 0.06)" strokeWidth="8" />
        {/* progress */}
        <motion.circle
          cx="90" cy="90" r={R}
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={C}
          initial={{ strokeDashoffset: C }}
          animate={active ? { strokeDashoffset: C * (1 - score / 100) } : { strokeDashoffset: C }}
          transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}
        />
        {/* subtle second ring */}
        <motion.circle
          cx="90" cy="90" r={R - 14}
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={C * 0.78}
          strokeOpacity="0.12"
          initial={{ strokeDashoffset: C * 0.78 }}
          animate={active ? { strokeDashoffset: 0 } : { strokeDashoffset: C * 0.78 }}
          transition={{ duration: 1.8, ease: "easeOut", delay: 0.3 }}
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <motion.span
          className="text-5xl font-semibold tracking-tight tabular-nums"
          style={{ color }}
          initial={{ opacity: 0, scale: 0.7 }}
          animate={active ? { opacity: 1, scale: 1 } : {}}
          transition={{ duration: 0.5, delay: 0.2 }}
        >
          {displayScore}
        </motion.span>
        <span className="text-xs text-fg-3 tabular-nums">/ 100</span>
      </div>
    </div>
  );
}

/* ─── checkpoint bar chart ───────────────────────────────────────────── */
function CheckpointBar({ passed, total, active }: { passed: number; total: number; active: boolean }) {
  const pct = total === 0 ? 0 : Math.round((passed / total) * 100);
  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between">
        <span className="text-xs font-medium text-fg-3">Checkpoints</span>
        <span className="text-sm font-semibold text-fg tabular-nums">{passed}/{total}</span>
      </div>
      <div className="progress-track w-full">
        <motion.div
          className="h-full rounded-full bg-accent"
          initial={{ width: 0 }}
          animate={active ? { width: `${pct}%` } : { width: 0 }}
          transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1], delay: 0.4 }}
        />
      </div>
      <div className="flex justify-between text-xs text-fg-3 tabular-nums">
        <span>{passed} passed</span>
        <span>{total - passed} failed</span>
      </div>
    </div>
  );
}

/* ─── mini sparkline bars ────────────────────────────────────────────── */
function ChecklistMiniChart({ items, active }: { items: ChecklistItem[]; active: boolean }) {
  return (
    <div className="flex items-end gap-[3px] h-8">
      {items.map((item, i) => (
        <motion.div
          key={i}
          className="flex-1 rounded-sm"
          style={{ background: item.met ? "var(--color-success)" : "var(--color-danger)", opacity: 0.7 }}
          initial={{ scaleY: 0, originY: "bottom" }}
          animate={active ? { scaleY: 1 } : { scaleY: 0 }}
          transition={{ duration: 0.3, delay: 0.5 + i * 0.05, ease: "easeOut" }}
        />
      ))}
    </div>
  );
}

/* ─── main modal ─────────────────────────────────────────────────────── */
export function ReportModal({ open, onClose, result, topic, onMint }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: false });

  const passedCount = result.checklist.filter((c) => c.met).length;
  const totalCount  = result.checklist.length;

  /* close on Escape */
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [open, onClose]);

  /* lock body scroll */
  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [open]);

  const [tab, setTab] = useState<"overview" | "checklist" | "feedback">("overview");

  useEffect(() => {
    if (open) setTab("overview");
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            className="backdrop fixed inset-0 z-[9000]"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
          />

          {/* Sheet */}
          <motion.div
            ref={ref}
            className="fixed inset-x-0 bottom-0 z-[9001] mx-auto flex max-h-[92vh] max-w-3xl flex-col overflow-hidden overlay rounded-b-none md:rounded-b-lg md:inset-0 md:m-auto md:max-h-[90vh] md:rounded-lg"
            initial={{ opacity: 0, y: 40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 40 }}
            transition={{ type: "spring", stiffness: 340, damping: 34 }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* ── header ─────────────────────────────────────────────── */}
            <div className="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
              <div className="flex items-center gap-3">
                <span className={`chip ${result.passed ? "chip-success" : "chip-danger"}`}>
                  {result.passed ? "Passed" : "Needs work"}
                </span>
                {topic && (
                  <span className="text-sm font-medium text-fg">{topic}</span>
                )}
              </div>
              <button
                onClick={onClose}
                className="btn btn-ghost btn-icon btn-sm"
                aria-label="Close"
              >
                <X className="size-4" strokeWidth={1.75} />
              </button>
            </div>

            {/* ── tabs ───────────────────────────────────────────────── */}
            <div className="flex shrink-0 gap-1 border-b border-line px-4">
              {(["overview", "checklist", "feedback"] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={[
                    "relative px-3 py-3 text-[13px] font-medium capitalize transition-colors",
                    tab === t ? "text-fg" : "text-fg-3 hover:text-fg",
                  ].join(" ")}
                >
                  {t}
                  {tab === t && (
                    <motion.span
                      layoutId="tab-line"
                      className="absolute inset-x-0 bottom-0 h-px bg-fg"
                      transition={{ type: "spring", stiffness: 400, damping: 32 }}
                    />
                  )}
                </button>
              ))}
            </div>

            {/* ── body ───────────────────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto">
              <AnimatePresence mode="wait">

                {/* ── OVERVIEW TAB ─────────────────────────────────── */}
                {tab === "overview" && (
                  <motion.div
                    key="overview"
                    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}
                    className="p-6"
                  >
                    {/* Score + meta row */}
                    <div className="mb-6 flex flex-col items-center gap-6 sm:flex-row">
                      <ScoreDonut score={result.score} passed={result.passed} active={open} />

                      <div className="flex flex-1 flex-col gap-5 w-full">
                        <CheckpointBar passed={passedCount} total={totalCount} active={open} />

                        {/* pass/fail pill row */}
                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-md border border-line bg-surface p-4 text-center">
                            <p className="stat-value">{passedCount}</p>
                            <p className="mt-0.5 text-xs text-fg-3">Checkpoints passed</p>
                          </div>
                          <div className="rounded-md border border-line bg-surface p-4 text-center">
                            <p className={`stat-value ${totalCount - passedCount > 0 ? "!text-danger" : "!text-success"}`}>
                              {totalCount - passedCount}
                            </p>
                            <p className="mt-0.5 text-xs text-fg-3">Checkpoints failed</p>
                          </div>
                        </div>

                        {/* mini sparkline */}
                        <ChecklistMiniChart items={result.checklist} active={open} />
                      </div>
                    </div>

                    {/* Overall feedback */}
                    <div className="mb-6 rounded-md border border-line bg-surface px-5 py-4">
                      <p className="mb-2 text-xs font-medium text-fg-3">Overall feedback</p>
                      <p className="text-sm leading-relaxed text-fg-2">{result.overallFeedback}</p>
                    </div>

                    {/* Strengths + gaps */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-md border border-line bg-surface p-4">
                        <p className="mb-3 text-xs font-medium text-fg-3">
                          Strengths
                        </p>
                        <ul className="space-y-2.5">
                          {result.strengths.map((s, i) => (
                            <motion.li
                              key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: 0.3 + i * 0.07 }}
                              className="flex items-start gap-2.5 text-xs text-fg-2"
                            >
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                              {s}
                            </motion.li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-md border border-line bg-surface p-4">
                        <p className="mb-3 text-xs font-medium text-fg-3">
                          Gaps to fix
                        </p>
                        <ul className="space-y-2.5">
                          {result.gaps.map((g, i) => (
                            <motion.li
                              key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: 0.3 + i * 0.07 }}
                              className="flex items-start gap-2.5 text-xs text-fg-2"
                            >
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                              {g}
                            </motion.li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    {/* Next topic */}
                    {result.nextTopic && (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.5 }}
                        className="mt-4 flex items-center justify-between rounded-md border border-line bg-surface px-5 py-3"
                      >
                        <div>
                          <p className="text-xs font-medium text-fg-3">Study next</p>
                          <p className="mt-0.5 text-sm font-semibold text-fg">{result.nextTopic}</p>
                        </div>
                        <ArrowRight className="size-4 text-fg-3" strokeWidth={1.75} />
                      </motion.div>
                    )}
                  </motion.div>
                )}

                {/* ── CHECKLIST TAB ─────────────────────────────────── */}
                {tab === "checklist" && (
                  <motion.div
                    key="checklist"
                    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}
                    className="p-6"
                  >
                    {/* summary bar */}
                    <div className="mb-5 flex items-center gap-4">
                      <div className="flex-1">
                        <div className="mb-1.5 flex justify-between text-xs text-fg-3 tabular-nums">
                          <span>{passedCount} passed</span>
                          <span>{Math.round((passedCount / totalCount) * 100)}%</span>
                        </div>
                        <div className="progress-track w-full">
                          <motion.div
                            className="h-full rounded-full bg-accent"
                            initial={{ width: 0 }}
                            animate={{ width: `${(passedCount / totalCount) * 100}%` }}
                            transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {result.checklist.map((item, idx) => (
                        <motion.div
                          key={idx}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: idx * 0.06, ease: [0.16, 1, 0.3, 1], duration: 0.35 }}
                          className={`rounded-md border bg-surface px-4 py-3 ${item.met ? "border-line" : "border-danger/20"}`}
                        >
                          <div className="flex items-start gap-3">
                            <span
                              className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${item.met ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}
                            >
                              {item.met ? <Check className="size-3" strokeWidth={2} /> : <X className="size-3" strokeWidth={2} />}
                            </span>
                            <div className="flex-1 min-w-0">
                              <p className={`text-sm font-medium leading-snug ${item.met ? "text-fg" : "text-fg-2"}`}>
                                {item.requirement}
                              </p>
                              <p className="mt-1 text-xs leading-relaxed text-fg-3">{item.comment}</p>
                            </div>
                            <span
                              className={`chip shrink-0 ${item.met ? "chip-success" : "chip-danger"}`}
                            >
                              {item.met ? "pass" : "fail"}
                            </span>
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  </motion.div>
                )}

                {/* ── FEEDBACK TAB ─────────────────────────────────── */}
                {tab === "feedback" && (
                  <motion.div
                    key="feedback"
                    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}
                    className="p-6 space-y-5"
                  >
                    {/* AI summary card */}
                    <div className="rounded-md border border-line bg-surface p-5">
                      <div className="mb-3 flex items-center gap-2">
                        <span className="text-xs font-medium text-fg-3">AI assessment summary</span>
                      </div>
                      <p className="text-sm leading-[1.85] text-fg-2">{result.overallFeedback}</p>
                    </div>

                    {/* Strengths detailed */}
                    <div>
                      <p className="mb-3 text-xs font-medium text-fg-3">What you did well</p>
                      <div className="space-y-2">
                        {result.strengths.map((s, i) => (
                          <motion.div
                            key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: i * 0.08 }}
                            className="flex items-start gap-3 rounded-md border border-line bg-surface px-4 py-3"
                          >
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                            <p className="text-sm text-fg-2">{s}</p>
                          </motion.div>
                        ))}
                      </div>
                    </div>

                    {/* Gaps detailed */}
                    <div>
                      <p className="mb-3 text-xs font-medium text-fg-3">Areas to improve</p>
                      <div className="space-y-2">
                        {result.gaps.map((g, i) => (
                          <motion.div
                            key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                            transition={{ delay: i * 0.08 }}
                            className="flex items-start gap-3 rounded-md border border-line bg-surface px-4 py-3"
                          >
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                            <p className="text-sm text-fg-2">{g}</p>
                          </motion.div>
                        ))}
                      </div>
                    </div>

                    {/* Next topic */}
                    {result.nextTopic && (
                      <div className="rounded-md border border-line bg-surface px-5 py-4">
                        <p className="text-xs font-medium text-fg-3">Recommended next topic</p>
                        <p className="mt-1.5 text-base font-semibold text-fg">{result.nextTopic}</p>
                        <p className="mt-1 text-xs text-fg-3">Based on your current gaps and skill level.</p>
                      </div>
                    )}
                  </motion.div>
                )}

              </AnimatePresence>
            </div>

            {/* ── footer CTA ─────────────────────────────────────────── */}
            <div className="shrink-0 border-t border-line px-6 py-4">
              {result.passed && onMint ? (
                <motion.button
                  onClick={onMint}
                  className="btn btn-primary btn-lg w-full"
                >
                  Mint Proof of Learning NFT →
                </motion.button>
              ) : (
                <button
                  onClick={onClose}
                  className="btn btn-secondary btn-lg w-full"
                >
                  Close report
                </button>
              )}
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

