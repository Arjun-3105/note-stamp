'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useAuth } from '@clerk/nextjs';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowRight,
  Check,
  GraduationCap,
  Lightbulb,
  Lock,
  Map as MapIcon,
  PenLine,
  Play,
  Plus,
  Puzzle,
  Shield,
} from 'lucide-react';
import { WalletButton } from '@/components/wallet/WalletButton';

/* ─── Data ──────────────────────────────────────────────────────── */
const AI_MODES = [
  { id: 'teacher',       label: 'AI Teacher',      icon: GraduationCap, desc: 'Ask questions and get step-by-step explanations.' },
  { id: 'corrector',     label: 'Corrector',       icon: PenLine,       desc: 'Get feedback and improve your notes and writing.' },
  { id: 'quiz_hint',     label: 'Quiz Hint',       icon: Lightbulb,     desc: 'Get a nudge when you\'re stuck, not the answer.' },
  { id: 'roadmap',       label: 'Roadmap Guide',   icon: MapIcon,       desc: 'See what to learn next and how to master it.' },
  { id: 'solver',        label: 'Problem Solver',  icon: Puzzle,        desc: 'Solve problems with guided steps and explanations.' },
];

const STEPS = [
  { n: '01', title: 'Import anything', desc: 'Drop a YouTube URL, PDF, GitHub repo, or paste text. Processed in under 60 seconds.' },
  { n: '02', title: 'AI builds your workspace', desc: 'Flashcards, checkpoints, concept maps, and a personal roadmap — all generated automatically.' },
  { n: '03', title: 'Study with 5 AI modes', desc: 'Switch between Teacher, Corrector, Quiz Hint, Roadmap Guide, and Problem Solver as you need.' },
  { n: '04', title: 'Earn verifiable proof', desc: 'Pass the assessment. Mint an NFT certificate on Polygon — permanently verifiable by anyone.' },
];

const PRICING = [
  {
    tier: 'Free',
    price: '$0',
    period: 'forever',
    desc: 'Everything you need to start learning smarter.',
    cta: 'Start free',
    href: '/sign-up',
    highlighted: false,
    features: ['3 workspaces', 'YouTube + PDF ingestion', 'AI flashcards & quizzes', 'All 5 AI modes', 'Community passport'],
  },
  {
    tier: 'Pro',
    price: '$12',
    period: '/ month',
    desc: 'Unlimited learning with full AI power.',
    cta: 'Start Pro',
    href: '/sign-up?plan=pro',
    highlighted: true,
    features: ['Unlimited workspaces', 'GitHub + audio ingestion', 'Concept maps & AI tutor', '1 free NFT certificate', 'Priority AI routing', 'Advanced analytics'],
  },
];

const FAQ = [
  { q: 'Is there a free plan?', a: 'Yes. 3 workspaces, YouTube & PDF ingestion, all 5 AI modes, and AI-generated flashcards & quizzes — forever. No credit card needed.' },
  { q: 'What sources can I import?', a: 'YouTube videos, PDFs, raw text/markdown, GitHub repositories, and audio recordings. More formats coming.' },
  { q: 'How do the NFT certificates work?', a: 'After passing a master assessment, we mint an ERC-721 token to your wallet on Polygon. The certificate is pinned to IPFS — verifiable by anyone on Polygonscan, permanently.' },
  { q: "How is this different from Anki or Notion?", a: "Anki doesn't auto-ingest sources. Notion doesn't quiz you or build concept maps. Neither issues verifiable credentials. Notestamp replaces all three with one adaptive loop." },
  { q: 'Do I need a crypto wallet?', a: 'Only to mint a certificate. All learning features work without a wallet. Connect one when you\'re ready to prove mastery.' },
];

const DEMO_CONVERSATIONS: Record<string, { user: string; ai: string }[]> = {
  teacher: [
    { user: "What is the attention mechanism in transformers?", ai: "Great question! The attention mechanism lets the model 'attend' to relevant parts of the input. For each word, it computes a weighted sum of all other words." },
  ],
  corrector: [
    { user: "The attention mechanism multiplies Query and Key matrices to get attention scores.", ai: "Almost right! Small correction: you compute the dot product of Q and K, then divide by √dₖ for stability before applying softmax. Then you multiply by V." },
  ],
  quiz_hint: [
    { user: "I'm stuck — what does softmax do in attention?", ai: "Think about it this way: you have a set of scores. What operation would convert them into probabilities that all add up to 1? Hint: it's an exponential function..." },
  ],
  roadmap: [
    { user: "What should I study next?", ai: "Based on your quiz scores, here's my recommendation:\n1. Scaled Dot Product (45%)\n2. Softmax & Normalization\n3. Multi-Head Attention" },
  ],
  solver: [
    { user: "I need to compute Attention(Q,K,V) where Q=K=V=[[1,0],[0,1]]", ai: "Let's go step by step:\n\nStep 1: Compute QKᵀ\n[[1,0],[0,1]] × [[1,0],[0,1]]ᵀ = [[1,0],[0,1]]\n\nYour turn for Step 2!" },
  ],
};

const fadeIn = (delay = 0) => ({
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.4, delay, ease: 'easeOut' as const },
});

function Logo() {
  return (
    <div className="flex items-center gap-2">
      <div className="size-5 rounded-[5px] bg-accent" aria-hidden />
      <span className="text-[15px] font-semibold tracking-tight text-fg">Notestamp</span>
    </div>
  );
}

/* ─── Interactive Hero Window ───────────────────────────────────── */
function HeroDemo() {
  const [activeMode, setActiveMode] = useState('teacher');
  const [messages, setMessages] = useState(DEMO_CONVERSATIONS['teacher']);
  const [inputVal, setInputVal] = useState('');
  const [typing, setTyping] = useState(false);
  const chatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages(DEMO_CONVERSATIONS[activeMode]);
    setInputVal('');
  }, [activeMode]);

  useEffect(() => {
    if (chatRef.current) {
      chatRef.current.scrollTop = chatRef.current.scrollHeight;
    }
  }, [messages, typing]);

  const handleSend = () => {
    if (!inputVal.trim()) return;
    const newMsg = { user: inputVal, ai: '' };
    setMessages(prev => [...prev, newMsg]);
    setInputVal('');
    setTyping(true);
    setTimeout(() => {
      setMessages(prev => {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...updated[updated.length - 1],
          ai: "I'm a demo — connect a source and I'll give you real, context-aware answers.",
        };
        return updated;
      });
      setTyping(false);
    }, 1200);
  };

  const mode = AI_MODES.find(m => m.id === activeMode)!;

  return (
    <div className="relative mx-auto flex h-[460px] w-full max-w-xl overflow-hidden rounded-lg border border-line bg-surface md:mx-0">

      {/* Sidebar Tabs */}
      <div className="flex w-[52px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-canvas p-2 sm:w-[160px]">
        <div className="mb-1 mt-1 hidden px-2 text-xs font-medium text-fg-3 sm:block">Modes</div>
        {AI_MODES.map(m => {
          const Icon = m.icon;
          const active = activeMode === m.id;
          return (
            <button
              key={m.id}
              onClick={() => setActiveMode(m.id)}
              className={`relative flex h-8 w-full items-center justify-center gap-2 rounded-sm px-2 text-left transition-colors duration-150 sm:justify-start ${active ? 'text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg'}`}
            >
              {active && (
                <motion.div
                  layoutId="activeHeroTab"
                  className="absolute inset-0 rounded-sm bg-hover"
                  transition={{ duration: 0.18, ease: 'easeOut' }}
                />
              )}
              <Icon className="relative z-10 size-4 shrink-0" strokeWidth={1.75} />
              <span className="relative z-10 hidden truncate text-[13px] font-medium sm:block">{m.label}</span>
            </button>
          );
        })}
      </div>

      {/* Chat Area */}
      <div className="flex min-w-0 flex-1 flex-col bg-surface">
        <div className="flex h-11 items-center gap-2 border-b border-line px-4">
          <span className="size-1.5 rounded-full bg-success" />
          <span className="text-[13px] font-medium text-fg">{mode.label}</span>
        </div>

        <div ref={chatRef} className="flex-1 space-y-4 overflow-y-auto p-4 scroll-smooth">
          <AnimatePresence initial={false}>
            {messages.map((msg, i) => (
              <motion.div key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="space-y-3">
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-md bg-raised px-3.5 py-2.5 text-[13px] text-fg border border-line-strong">
                    {msg.user}
                  </div>
                </div>
                {msg.ai && (
                  <div className="flex justify-start">
                    <div className="max-w-[90%] whitespace-pre-line px-1 text-[13px] leading-relaxed text-fg-2">
                      {msg.ai}
                    </div>
                  </div>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
          {typing && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 px-1 text-[13px] text-fg-3">
              <span className="spinner" />
              Thinking…
            </motion.div>
          )}
        </div>

        <div className="border-t border-line p-3">
          <div className="flex items-center gap-2">
            <input
              value={inputVal}
              onChange={e => setInputVal(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSend()}
              placeholder="Ask a question..."
              className="input"
            />
            <button
              onClick={handleSend}
              className="btn btn-secondary h-9"
            >
              Send
            </button>
          </div>
        </div>
      </div>

    </div>
  );
}

/* ─── FAQ Item ──────────────────────────────────────────────────── */
function FAQItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-line">
      <button
        className="flex w-full items-center justify-between gap-4 py-5 text-left text-fg transition-colors duration-150 hover:text-fg-2"
        onClick={() => setOpen(!open)}
      >
        <span className="text-[15px] font-medium">{q}</span>
        <motion.span animate={{ rotate: open ? 45 : 0 }} transition={{ duration: 0.15 }} className="text-fg-3">
          <Plus className="size-4" strokeWidth={1.75} />
        </motion.span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="max-w-3xl pb-5 text-sm leading-relaxed text-fg-2">
              {a}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─── Page ──────────────────────────────────────────────────────── */
export default function HomePage() {
  const { isSignedIn } = useAuth();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const fn = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', fn, { passive: true });
    return () => window.removeEventListener('scroll', fn);
  }, []);

  return (
    <div className="min-h-screen overflow-x-hidden bg-canvas text-fg">

      {/* ── NAV ─────────────────────────────────────────────────── */}
      <header
        className={`fixed inset-x-0 top-0 z-50 h-14 border-b transition-colors duration-150 ${scrolled ? 'border-line bg-canvas/85 backdrop-blur-md' : 'border-transparent bg-transparent'}`}
      >
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-8">
            <Logo />
            <nav className="hidden items-center gap-1 lg:flex">
              {[['#modes', 'Features'], ['#how', 'How it works'], ['#pricing', 'Pricing'], ['#faq', 'FAQ']].map(([href, label]) => (
                <a key={href} href={href} className="btn btn-ghost btn-sm">
                  {label}
                </a>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden sm:flex">
              <WalletButton variant="header" labelConnect="Connect wallet" className="hidden md:inline-flex" />
            </div>
            {isSignedIn ? (
              <Link href="/dashboard" className="btn btn-primary">
                Dashboard
              </Link>
            ) : (
              <>
                <Link href="/sign-in" className="btn btn-ghost hidden sm:inline-flex">
                  Log in
                </Link>
                <Link href="/sign-up" className="btn btn-primary">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* ── HERO (2-Column) ─────────────────────────────────────── */}
      <section className="relative mx-auto flex max-w-6xl flex-col items-center gap-14 px-6 pb-24 pt-32 lg:flex-row lg:gap-12 lg:pt-40">

        <div className="flex-1 text-center lg:text-left">
          <motion.div {...fadeIn(0)} className="chip mb-6">
            <span className="size-1.5 rounded-full bg-accent" />
            AI workspace for real learning
          </motion.div>

          <motion.h1
            {...fadeIn(0.05)}
            className="mb-5 text-4xl font-semibold leading-[1.05] tracking-tight text-fg sm:text-6xl"
          >
            Learn deeper.<br />
            Remember longer.<br />
            Master anything.
          </motion.h1>

          <motion.p
            {...fadeIn(0.1)}
            className="mx-auto mb-8 max-w-md text-base leading-relaxed text-fg-2 sm:text-lg lg:mx-0"
          >
            Notestamp turns any content into understanding, tracks your progress, and helps you master what matters.
          </motion.p>

          <motion.div
            {...fadeIn(0.15)}
            className="mb-6 flex w-full flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start"
          >
            <Link href={isSignedIn ? '/dashboard' : '/sign-up'} className="btn btn-primary btn-lg w-full sm:w-auto">
              Get started free
              <ArrowRight strokeWidth={1.75} />
            </Link>
            <a href="#how" className="btn btn-secondary btn-lg w-full sm:w-auto">
              <Play strokeWidth={1.75} />
              See how it works
            </a>
          </motion.div>
          <motion.div
            {...fadeIn(0.2)}
            className="mb-10 flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start"
          >
            <WalletButton variant="header" labelConnect="Link MetaMask for NFT certificates" />
            <span className="hidden text-xs text-fg-3 sm:inline">Mint on Sepolia · No gas to connect</span>
          </motion.div>

          {/* Trust Row */}
          <motion.div
            {...fadeIn(0.25)}
            className="flex items-center justify-center gap-6 text-[13px] text-fg-2 lg:justify-start"
          >
            <span className="flex items-center gap-2"><Lock className="size-4 text-fg-3" strokeWidth={1.75} /> No credit card required</span>
            <span className="flex items-center gap-2"><Shield className="size-4 text-fg-3" strokeWidth={1.75} /> Privacy focused</span>
          </motion.div>
        </div>

        <div className="relative flex w-full flex-1 justify-center lg:justify-end">
          <motion.div {...fadeIn(0.15)} className="w-full max-w-[600px]">
            <HeroDemo />
          </motion.div>
        </div>

      </section>

      {/* ── AI MODES ────────────────────────────────────────────── */}
      <section id="modes" className="border-t border-line px-6 py-24">
        <div className="mx-auto max-w-6xl">
          <div className="mb-10 max-w-xl">
            <h2 className="mb-2 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
              Five AI modes. One workspace.
            </h2>
            <p className="text-fg-2">Switch how the assistant helps you, without leaving your notes.</p>
          </div>

          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-2 lg:grid-cols-5">
            {AI_MODES.map((m, i) => {
              const Icon = m.icon;
              return (
                <motion.div
                  key={m.id}
                  initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.4, delay: i * 0.05 }}
                  className="flex flex-col bg-surface p-5"
                >
                  <Icon className="mb-4 size-[18px] text-fg-2" strokeWidth={1.75} />
                  <h3 className="mb-1.5 text-sm font-semibold text-fg">{m.label}</h3>
                  <p className="text-[13px] leading-relaxed text-fg-2">{m.desc}</p>
                </motion.div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── HOW IT WORKS ──────────────────────────────────────── */}
      <section id="how" className="border-t border-line px-6 py-24">
        <div className="mx-auto max-w-6xl">
          <div className="mb-10 max-w-xl">
            <h2 className="mb-2 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
              The workflow
            </h2>
            <p className="text-fg-2">From raw source to verified mastery in four steps.</p>
          </div>
          <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <motion.div
                key={s.n}
                initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.4, delay: i * 0.05 }}
                className="flex flex-col bg-surface p-6"
              >
                <span className="mb-6 font-mono text-xs tabular-nums text-fg-3">{s.n}</span>
                <h3 className="mb-2 text-base font-semibold text-fg">{s.title}</h3>
                <p className="text-[13px] leading-relaxed text-fg-2">{s.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ── PRICING ───────────────────────────────────────────── */}
      <section id="pricing" className="border-t border-line px-6 py-24">
        <div className="mx-auto max-w-4xl">
          <div className="mb-10 text-center">
            <h2 className="mb-2 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">Simple pricing</h2>
            <p className="text-fg-2">Start free. Upgrade when you&apos;re ready.</p>
          </div>

          <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-2">
            {PRICING.map((p, i) => (
              <motion.div
                key={p.tier}
                initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }} transition={{ duration: 0.4, delay: i * 0.05 }}
                className={`relative flex flex-col rounded-lg border bg-surface p-6 ${p.highlighted ? 'border-accent/50' : 'border-line'}`}
              >
                <div className="mb-5 flex items-start justify-between gap-3">
                  <div>
                    <h3 className="mb-1 text-base font-semibold text-fg">{p.tier}</h3>
                    <p className="text-[13px] text-fg-2">{p.desc}</p>
                  </div>
                  {p.highlighted && (
                    <span className="chip chip-accent">Popular</span>
                  )}
                </div>

                <div className="mb-6 flex items-baseline gap-1.5">
                  <span className="text-4xl font-semibold tabular-nums tracking-tight text-fg">{p.price}</span>
                  <span className="text-sm text-fg-3">{p.period}</span>
                </div>

                <ul className="mb-8 flex-1 space-y-2.5 border-t border-line pt-5">
                  {p.features.map(f => (
                    <li key={f} className="flex items-center gap-2.5 text-[13px] text-fg-2">
                      <Check className={`size-4 shrink-0 ${p.highlighted ? 'text-accent-fg' : 'text-fg-3'}`} strokeWidth={1.75} />
                      {f}
                    </li>
                  ))}
                </ul>

                <Link
                  href={p.href}
                  className={`btn btn-lg w-full ${p.highlighted ? 'btn-primary' : 'btn-secondary'}`}
                >
                  {p.cta}
                </Link>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ── FAQ ───────────────────────────────────────────────── */}
      <section id="faq" className="border-t border-line px-6 py-24">
        <div className="mx-auto max-w-3xl">
          <h2 className="mb-8 text-2xl font-semibold tracking-tight text-fg sm:text-3xl">Frequently asked</h2>
          <div className="border-t border-line">
            {FAQ.map(item => <FAQItem key={item.q} {...item} />)}
          </div>
        </div>
      </section>

      {/* ── FOOTER ────────────────────────────────────────────── */}
      <footer className="border-t border-line px-6 py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-6 md:flex-row">
          <div className="flex items-center gap-4">
            <Logo />
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1">
            <WalletButton variant="compact" labelConnect="Connect wallet" />
            <a href="#" className="btn btn-ghost btn-sm">Terms</a>
            <a href="#" className="btn btn-ghost btn-sm">Privacy</a>
            <a href="#" className="btn btn-ghost btn-sm">Twitter</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
