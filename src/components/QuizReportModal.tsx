"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Check, CircleCheck, Lightbulb, Loader2, Target, X } from "lucide-react";

/* ─── types ──────────────────────────────────────────────────────────────── */
export type QuizQuestionResult = {
  question: string;
  options: string[];
  yourAnswerIndex: number | undefined;
  correctAnswerIndex: number;
  isCorrect: boolean;
};

export type AiAnalysis = {
  overallFeedback: string;
  weaknesses: { concept: string; why: string; studyTip: string }[];
  strengths: string[];
  nextTopic: string;
};

export type QuizReportData = {
  score: number;
  passed: boolean;
  correct: number;
  total: number;
  topic: string;
  questions: QuizQuestionResult[];
};

export type MintContext = {
  walletAddress: string;
  connecting: boolean;
  hasWalletExtension: boolean;
  connectWallet: () => void;
  minting: boolean;
  mintErr: string;
  mintSuccess: { txHash: string; explorerUrl: string } | null;
  doMint: () => void;
};

interface Props {
  open: boolean;
  onClose: () => void;
  data: QuizReportData;
  mintContext?: MintContext;
  onRetry?: () => void;
}

/* ─── count-up hook ──────────────────────────────────────────────────────── */
function useCountUp(target: number, duration = 1400, enabled = true) {
  const startRef = useRef<number | null>(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) {
      startRef.current = null;
      return;
    }
    startRef.current = Date.now();
    const start = startRef.current;
    const timer = setInterval(() => {
      const p = Math.min((Date.now() - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      setCount(Math.round(target * eased));
      if (p >= 1) clearInterval(timer);
    }, 16);
    return () => {
      clearInterval(timer);
      setCount(0);
    };
  }, [target, duration, enabled]);
  return count;
}

/* ─── score donut ────────────────────────────────────────────────────────── */
function ScoreDonut({ score, passed, active }: { score: number; passed: boolean; active: boolean }) {
  const R = 72;
  const C = 2 * Math.PI * R;
  const displayScore = useCountUp(score, 1400, active);
  const color = passed ? "var(--color-success)" : "var(--color-danger)";
  return (
    <div className="relative mx-auto" style={{ width: 180, height: 180 }}>
      <svg width="180" height="180" viewBox="0 0 180 180" className="-rotate-90 absolute inset-0">
        <circle cx="90" cy="90" r={R} fill="none" stroke="rgb(255 255 255 / 0.06)" strokeWidth="8" />
        <motion.circle
          cx="90" cy="90" r={R} fill="none" stroke={color}
          strokeWidth="8" strokeLinecap="round" strokeDasharray={C}
          initial={{ strokeDashoffset: C }}
          animate={active ? { strokeDashoffset: C * (1 - score / 100) } : { strokeDashoffset: C }}
          transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1], delay: 0.15 }}
        />
        <motion.circle
          cx="90" cy="90" r={R - 14} fill="none" stroke={color}
          strokeWidth="2" strokeLinecap="round"
          strokeDasharray={C * 0.78} strokeOpacity="0.12"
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

/* ─── mini answer bars ───────────────────────────────────────────────────── */
function AnswerBars({ questions, active }: { questions: QuizQuestionResult[]; active: boolean }) {
  return (
    <div className="flex items-end gap-[3px] h-8">
      {questions.map((q, i) => (
        <motion.div
          key={i} className="flex-1 rounded-sm"
          style={{ background: q.isCorrect ? "var(--color-success)" : "var(--color-danger)", opacity: 0.7 }}
          initial={{ scaleY: 0, originY: "bottom" }}
          animate={active ? { scaleY: 1 } : { scaleY: 0 }}
          transition={{ duration: 0.3, delay: 0.5 + i * 0.05, ease: "easeOut" }}
        />
      ))}
    </div>
  );
}

/* ─── option label (A B C D) ─────────────────────────────────────────────── */
function OptionLabel({ index }: { index: number }) {
  return (
    <span className="font-mono text-[11px] font-medium text-fg-3">
      {String.fromCharCode(65 + index)}.
    </span>
  );
}

/* ─── main modal ─────────────────────────────────────────────────────────── */
export function QuizReportModal({ open, onClose, data, mintContext, onRetry }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  const [tab, setTab] = useState<"overview" | "questions" | "improve">("overview");
  const [aiAnalysis, setAiAnalysis] = useState<AiAnalysis | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const hasFetchedRef = useRef(false);

  // Reset analysis state when quiz results change (user retried)
  useEffect(() => {
    hasFetchedRef.current = false;
    setAiAnalysis(null);
  }, [data.correct, data.total]);

  // Reset tab to "overview" when modal re-opens — derived state pattern (no effect needed)
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open) setTab("overview");
  }

  const [aiError, setAiError] = useState(false);

  const fetchAnalysis = useCallback(async () => {
    if (hasFetchedRef.current || aiLoading) return;
    hasFetchedRef.current = true;
    setAiLoading(true);
    setAiError(false);
    try {
      const res = await fetch("/api/quiz/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: data.topic, questions: data.questions }),
      });
      if (!res.ok) throw new Error("API error");
      const result: AiAnalysis = await res.json();
      if (!result.overallFeedback) throw new Error("Empty response");
      setAiAnalysis(result);
    } catch {
      setAiError(true);
      hasFetchedRef.current = false; // allow retry
    } finally {
      setAiLoading(false);
    }
  }, [data.topic, data.questions, aiLoading]);

  // Kick off AI analysis as soon as the modal opens
  useEffect(() => {
    if (open && !hasFetchedRef.current) fetchAnalysis();
  }, [open, fetchAnalysis]);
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

  /* derive gap/strength lists from wrong/right questions */
  const wrongQuestions = data.questions.filter((q) => !q.isCorrect);
  const rightQuestions = data.questions.filter((q) => q.isCorrect);

  /* truncate question text to a reasonable label */
  const truncate = (s: string, n = 72) => s.length > n ? s.slice(0, n) + "…" : s;

  /* recommended next topic */
  const nextTopic = wrongQuestions.length === 0
    ? `Advanced ${data.topic}`
    : `${data.topic} — review missed concepts`;

  const accuracyPct = Math.round((data.correct / Math.max(1, data.total)) * 100);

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
            {/* ── header ─────────────────────────────────────────────────── */}
            <div className="flex shrink-0 items-center justify-between border-b border-line px-6 py-4">
              <div className="flex items-center gap-3">
                <span className={`chip ${data.passed ? "chip-success" : "chip-danger"}`}>
                  {data.passed ? "Passed" : "Needs work"}
                </span>
                <span className="text-sm font-medium text-fg">{data.topic}</span>
                <span className="text-xs text-fg-3">MCQ quiz</span>
              </div>
              <button
                onClick={onClose}
                className="btn btn-ghost btn-icon btn-sm"
                aria-label="Close"
              >
                <X className="size-4" strokeWidth={1.75} />
              </button>
            </div>

            {/* ── tabs ───────────────────────────────────────────────────── */}
            <div className="flex shrink-0 gap-1 border-b border-line px-4">
              {(["overview", "questions", "improve"] as const).map((t) => (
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
                      layoutId="quiz-tab-line"
                      className="absolute inset-x-0 bottom-0 h-px bg-fg"
                      transition={{ type: "spring", stiffness: 400, damping: 32 }}
                    />
                  )}
                </button>
              ))}
            </div>

            {/* ── body ───────────────────────────────────────────────────── */}
            <div className="flex-1 overflow-y-auto">
              <AnimatePresence mode="wait">

                {/* ── OVERVIEW TAB ──────────────────────────────────────── */}
                {tab === "overview" && (
                  <motion.div
                    key="overview"
                    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}
                    className="p-6"
                  >
                    <div className="mb-6 flex flex-col items-center gap-6 sm:flex-row">
                      <ScoreDonut score={data.score} passed={data.passed} active={open} />

                      <div className="flex flex-1 flex-col gap-5 w-full">
                        {/* accuracy bar */}
                        <div className="space-y-2">
                          <div className="flex items-end justify-between">
                            <span className="text-xs font-medium text-fg-3">Accuracy</span>
                            <span className="text-sm font-semibold text-fg tabular-nums">{data.correct}/{data.total}</span>
                          </div>
                          <div className="progress-track w-full">
                            <motion.div
                              className="h-full rounded-full bg-accent"
                              initial={{ width: 0 }}
                              animate={open ? { width: `${accuracyPct}%` } : { width: 0 }}
                              transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1], delay: 0.4 }}
                            />
                          </div>
                          <div className="flex justify-between text-xs text-fg-3 tabular-nums">
                            <span>{data.correct} correct</span>
                            <span>{data.total - data.correct} wrong</span>
                          </div>
                        </div>

                        {/* correct/wrong stat cards */}
                        <div className="grid grid-cols-2 gap-3">
                          <div className="rounded-md border border-line bg-surface p-4 text-center">
                            <p className="stat-value">{data.correct}</p>
                            <p className="mt-0.5 text-xs text-fg-3">Correct answers</p>
                          </div>
                          <div className="rounded-md border border-line bg-surface p-4 text-center">
                            <p className={`stat-value ${data.total - data.correct > 0 ? "!text-danger" : "!text-success"}`}>
                              {data.total - data.correct}
                            </p>
                            <p className="mt-0.5 text-xs text-fg-3">Wrong answers</p>
                          </div>
                        </div>

                        <AnswerBars questions={data.questions} active={open} />
                      </div>
                    </div>

                    {/* overall verdict text — AI-powered when ready */}
                    <div className="mb-6 rounded-md border border-line bg-surface px-5 py-4">
                      <div className="mb-2 flex items-center gap-2">
                        <p className="text-xs font-medium text-fg-3">AI feedback</p>
                        {aiLoading && (
                          <span className="flex items-center gap-1.5 text-xs text-fg-3">
                            <span className="spinner !size-3" />
                            analysing
                          </span>
                        )}
                      </div>
                      <p className="text-sm leading-relaxed text-fg-2">
                        {aiAnalysis?.overallFeedback ?? (
                          data.passed
                            ? `You scored ${data.score}/100 — answering ${data.correct} out of ${data.total} questions correctly. Strong understanding of ${data.topic}. You're ready to mint your Proof of Learning NFT.`
                            : `You scored ${data.score}/100 — ${data.correct} out of ${data.total} correct. ${wrongQuestions.length} concept${wrongQuestions.length !== 1 ? "s" : ""} need more attention before you're ready to pass. Review the "Improve" tab for specific areas to focus on.`
                        )}
                      </p>
                    </div>

                    {/* strengths / gaps grid */}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded-md border border-line bg-surface p-4">
                        <p className="mb-3 text-xs font-medium text-fg-3">You knew</p>
                        {rightQuestions.length === 0 ? (
                          <p className="text-xs text-fg-2">No correct answers yet.</p>
                        ) : (
                          <ul className="space-y-2.5">
                            {rightQuestions.map((q, i) => (
                              <motion.li
                                key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: 0.3 + i * 0.07 }}
                                className="flex items-start gap-2.5 text-xs text-fg-2"
                              >
                                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                                {truncate(q.question, 60)}
                              </motion.li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="rounded-md border border-line bg-surface p-4">
                        <p className="mb-3 text-xs font-medium text-fg-3">Needs review</p>
                        {wrongQuestions.length === 0 ? (
                          <p className="text-xs text-fg-2">All correct — perfect score!</p>
                        ) : (
                          <ul className="space-y-2.5">
                            {wrongQuestions.map((q, i) => (
                              <motion.li
                                key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: 0.3 + i * 0.07 }}
                                className="flex items-start gap-2.5 text-xs text-fg-3"
                              >
                                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                                {truncate(q.question, 60)}
                              </motion.li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>

                    {/* next topic */}
                    <motion.div
                      initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.5 }}
                      className="mt-4 flex items-center justify-between rounded-md border border-line bg-surface px-5 py-3"
                    >
                      <div>
                        <p className="text-xs font-medium text-fg-3">Study next</p>
                        <p className="mt-0.5 text-sm font-semibold text-fg">{nextTopic}</p>
                      </div>
                      <ArrowRight className="size-4 text-fg-3" strokeWidth={1.75} />
                    </motion.div>
                  </motion.div>
                )}

                {/* ── QUESTIONS TAB ─────────────────────────────────────── */}
                {tab === "questions" && (
                  <motion.div
                    key="questions"
                    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}
                    className="p-6"
                  >
                    {/* summary bar */}
                    <div className="mb-5">
                      <div className="mb-1.5 flex justify-between text-xs text-fg-3 tabular-nums">
                        <span>{data.correct} correct</span>
                        <span>{accuracyPct}%</span>
                      </div>
                      <div className="progress-track w-full">
                        <motion.div
                          className="h-full rounded-full bg-accent"
                          initial={{ width: 0 }}
                          animate={{ width: `${accuracyPct}%` }}
                          transition={{ duration: 1, ease: [0.16, 1, 0.3, 1] }}
                        />
                      </div>
                    </div>

                    <div className="space-y-3">
                      {data.questions.map((q, idx) => (
                        <motion.div
                          key={idx}
                          initial={{ opacity: 0, x: -10 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ delay: idx * 0.05, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                          className={`rounded-md border bg-surface p-4 ${q.isCorrect ? "border-line" : "border-danger/20"}`}
                        >
                          {/* question header */}
                          <div className="mb-3 flex items-start gap-3">
                            <span
                              className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${q.isCorrect ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}
                            >
                              {q.isCorrect ? <Check className="size-3" strokeWidth={2} /> : <X className="size-3" strokeWidth={2} />}
                            </span>
                            <p className="flex-1 text-sm font-medium leading-snug text-fg">
                              {q.question}
                            </p>
                            <span
                              className={`chip shrink-0 ${q.isCorrect ? "chip-success" : "chip-danger"}`}
                            >
                              {q.isCorrect ? "correct" : "wrong"}
                            </span>
                          </div>

                          {/* options */}
                          <div className="ml-8 space-y-1.5">
                            {q.options.map((opt, oi) => {
                              const isCorrect = oi === q.correctAnswerIndex;
                              const isYours   = oi === q.yourAnswerIndex;
                              const highlight = isCorrect
                                ? "border-success/25 bg-success-soft text-fg"
                                : isYours && !q.isCorrect
                                  ? "border-danger/25 bg-danger-soft text-danger"
                                  : "border-transparent text-fg-2";
                              return (
                                <div
                                  key={oi}
                                  className={`flex items-center gap-2.5 rounded-sm border px-3 py-2 text-xs ${highlight}`}
                                >
                                  <OptionLabel index={oi} />
                                  <span className="flex-1">{opt}</span>
                                  {isCorrect && (
                                    <span className="text-[11px] font-medium text-success">correct</span>
                                  )}
                                  {isYours && !q.isCorrect && (
                                    <span className="text-[11px] font-medium text-danger">your answer</span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  </motion.div>
                )}

                {/* ── IMPROVE TAB ───────────────────────────────────────── */}
                {tab === "improve" && (
                  <motion.div
                    key="improve"
                    initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}
                    className="p-6 space-y-5"
                  >
                    {/* AI loading skeleton */}
                    {aiLoading && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-2 mb-4">
                          <span className="spinner !size-3" />
                          <p className="text-xs font-medium text-fg-3">
                            AI is analysing your answers…
                          </p>
                        </div>
                        {[1, 2, 3].map((i) => (
                          <div key={i} className="rounded-md border border-line bg-surface p-4 space-y-2">
                            <div className="skeleton h-2.5 w-2/3" />
                            <div className="skeleton h-2 w-full" />
                            <div className="skeleton h-2 w-4/5" />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* AI error state with retry */}
                    {!aiLoading && aiError && (
                      <div className="rounded-md border border-warn/25 bg-warn-soft px-5 py-4">
                        <p className="text-sm font-semibold text-warn mb-1">Couldn't load AI analysis</p>
                        <p className="text-xs text-fg-3 mb-3">The AI coach is unavailable right now. You can still review your answers in the Questions tab.</p>
                        <button
                          onClick={() => { hasFetchedRef.current = false; fetchAnalysis(); }}
                          className="btn btn-secondary btn-sm"
                        >
                          Retry analysis
                        </button>
                      </div>
                    )}

                    {/* Perfect score state */}
                    {!aiLoading && !aiError && wrongQuestions.length === 0 && (
                      <div className="rounded-md border border-line bg-surface px-5 py-6 text-center">
                        <div className="empty-state-icon mx-auto mb-3"><Target className="size-4" strokeWidth={1.75} /></div>
                        <p className="text-sm font-semibold text-fg mb-1">Perfect score!</p>
                        <p className="text-xs text-fg-3">No concepts to revisit — you got everything right.</p>
                      </div>
                    )}

                    {/* AI-powered weakness breakdown */}
                    {!aiLoading && !aiError && wrongQuestions.length > 0 && (
                      <div>
                        <div className="mb-3 flex items-center gap-2">
                          <p className="text-xs font-medium text-fg-3">
                            Concepts to revisit ({wrongQuestions.length})
                          </p>
                          {aiAnalysis && (
                            <span className="chip chip-accent">
                              AI
                            </span>
                          )}
                        </div>
                        <div className="space-y-3">
                          {wrongQuestions.map((q, i) => {
                            const aiWeak = aiAnalysis?.weaknesses?.[i];
                            return (
                              <motion.div
                                key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                                transition={{ delay: i * 0.07 }}
                                className="rounded-md border border-line bg-surface p-4"
                              >
                                {/* Concept tag */}
                                {aiWeak?.concept ? (
                                  <span className="chip chip-danger mb-2">
                                    {aiWeak.concept}
                                  </span>
                                ) : (
                                  <span className="chip mb-2">
                                    Q{i + 1}
                                  </span>
                                )}

                                <p className="text-sm font-medium text-fg leading-snug">{q.question}</p>

                                {/* Correct / your answer */}
                                <div className="mt-3 space-y-1.5">
                                  <div className="flex items-start gap-2 rounded-sm border border-success/20 bg-success-soft px-3 py-2">
                                    <span className="mt-px text-[11px] font-medium text-success shrink-0">Correct</span>
                                    <span className="flex-1 text-xs text-fg">
                                      {String.fromCharCode(65 + q.correctAnswerIndex)}. {q.options[q.correctAnswerIndex]}
                                    </span>
                                  </div>
                                  {q.yourAnswerIndex !== undefined && !q.isCorrect && (
                                    <div className="flex items-start gap-2 rounded-sm border border-danger/20 bg-danger-soft px-3 py-2">
                                      <span className="mt-px text-[11px] font-medium text-danger shrink-0">Yours</span>
                                      <span className="flex-1 text-xs text-danger">
                                        {String.fromCharCode(65 + q.yourAnswerIndex)}. {q.options[q.yourAnswerIndex]}
                                      </span>
                                    </div>
                                  )}
                                </div>

                                {/* AI explanation + study tip */}
                                {aiWeak ? (
                                  <div className="mt-3 space-y-2 border-t border-line pt-3">
                                    <p className="text-xs text-fg-2 leading-relaxed">
                                      <span className="font-medium text-fg">Why this matters: </span>
                                      {aiWeak.why}
                                    </p>
                                    <div className="flex items-start gap-2 rounded-sm border border-line bg-raised px-3 py-2.5">
                                      <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-fg-2" strokeWidth={1.75} />
                                      <div>
                                        <p className="text-xs font-medium text-fg mb-1">Study tip</p>
                                        <p className="text-xs text-fg-2 leading-relaxed">{aiWeak.studyTip}</p>
                                      </div>
                                    </div>
                                  </div>
                                ) : (
                                  /* Static fallback when AI didn't return this entry */
                                  <p className="mt-2 text-xs text-fg-2">Review this concept and try the question again.</p>
                                )}
                              </motion.div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* AI strengths */}
                    {!aiLoading && !aiError && (aiAnalysis?.strengths ?? rightQuestions.map((q) => q.question)).length > 0 && (
                      <div>
                        <p className="mb-3 text-xs font-medium text-fg-3">
                          What you nailed
                        </p>
                        <div className="space-y-2">
                          {(aiAnalysis?.strengths ?? rightQuestions.map((q) => truncate(q.question, 80))).map((s, i) => (
                            <motion.div
                              key={i} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}
                              transition={{ delay: 0.2 + i * 0.06 }}
                              className="flex items-start gap-3 rounded-md border border-line bg-surface px-4 py-3"
                            >
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                              <p className="text-xs text-fg-2 leading-relaxed">{s}</p>
                            </motion.div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Next topic recommendation */}
                    {!aiLoading && !aiError && (
                      <div className="rounded-md border border-line bg-surface px-5 py-4">
                        <p className="text-xs font-medium text-fg-3">Study next</p>
                        <p className="mt-1.5 text-base font-semibold text-fg">
                          {aiAnalysis?.nextTopic ?? nextTopic}
                        </p>
                        <p className="mt-1 text-xs text-fg-3">
                          {wrongQuestions.length > 0
                            ? `Master the ${wrongQuestions.length} missed concept${wrongQuestions.length !== 1 ? "s" : ""} above, then move forward.`
                            : "You've mastered this topic — move on to the next challenge."
                          }
                        </p>
                      </div>
                    )}
                  </motion.div>
                )}

              </AnimatePresence>
            </div>

            {/* ── footer CTA ──────────────────────────────────────────────── */}
            <div className="shrink-0 border-t border-line px-6 py-4 space-y-3">

              {/* ── Mint success banner ── */}
              <AnimatePresence>
                {mintContext?.mintSuccess && (
                  <motion.a
                    href={mintContext.mintSuccess.explorerUrl}
                    target="_blank" rel="noopener noreferrer"
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    className="flex items-center gap-3 rounded-md border border-success/25 bg-success-soft px-4 py-3 text-xs text-success transition-colors hover:border-success/40"
                  >
                    <CircleCheck className="size-4 shrink-0" strokeWidth={1.75} />
                    <span className="flex-1 font-medium">NFT minted! View on Etherscan →</span>
                    <span className="font-mono text-[11px] text-success">
                      {mintContext.mintSuccess.txHash.slice(0, 10)}…
                    </span>
                  </motion.a>
                )}
              </AnimatePresence>

              {/* ── error ── */}
              <AnimatePresence>
                {mintContext?.mintErr && (
                  <motion.p
                    initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    className="rounded-md border border-danger/25 bg-danger-soft px-4 py-2.5 text-xs text-danger"
                  >
                    {mintContext.mintErr}
                  </motion.p>
                )}
              </AnimatePresence>

              {/* ── wallet address pill (when connected, not yet minted) ── */}
              {mintContext && data.passed && !mintContext.mintSuccess && mintContext.walletAddress && (
                <div className="flex items-center gap-2 rounded-md border border-line bg-raised px-3.5 py-2.5">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-fg-2">{mintContext.walletAddress}</span>
                  <span className="chip shrink-0">Sepolia</span>
                </div>
              )}

              {/* ── primary action row ── */}
              <div className="flex gap-3">
                {data.passed && mintContext && !mintContext.mintSuccess ? (
                  mintContext.walletAddress ? (
                    /* wallet connected → mint button */
                    <motion.button

                      onClick={mintContext.doMint}
                      disabled={mintContext.minting}
                      className="btn btn-primary btn-lg flex-1"
                    >
                      {mintContext.minting ? (
                        <span className="flex items-center justify-center gap-2">
                          <Loader2 className="size-4 animate-spin" strokeWidth={1.75} />
                          Minting on Sepolia…
                        </span>
                      ) : (
                        "Mint Proof of Learning NFT →"
                      )}
                    </motion.button>
                  ) : (
                    /* no wallet → connect button */
                    <motion.button

                      onClick={mintContext.connectWallet}
                      disabled={mintContext.connecting || !mintContext.hasWalletExtension}
                      className="btn btn-primary btn-lg flex-1"
                    >
                      {mintContext.connecting
                        ? "Connecting…"
                        : !mintContext.hasWalletExtension
                        ? "Install MetaMask to mint"
                        : "Connect Wallet to Mint →"}
                    </motion.button>
                  )
                ) : null}

                {/* close / retry */}
                {mintContext?.mintSuccess ? (
                  <button
                    onClick={onClose}
                    className="btn btn-primary btn-lg flex-1"
                  >
                    Done
                  </button>
                ) : (
                  <>
                    <button
                      onClick={onClose}
                      className={[
                        "btn btn-secondary btn-lg",
                        data.passed && mintContext ? "px-5" : "flex-1",
                      ].join(" ")}
                    >
                      {data.passed && mintContext ? "Close" : "Close report"}
                    </button>
                    {!data.passed && onRetry && (
                      <motion.button
 onClick={() => { onClose(); onRetry(); }}
                        className="btn btn-primary btn-lg flex-1"
                      >
                        Retry quiz
                      </motion.button>
                    )}
                  </>
                )}
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

