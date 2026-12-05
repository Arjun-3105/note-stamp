'use client';
import { useState, useCallback, useEffect, useRef } from 'react';
import { useWallet } from '@/hooks/useWallet';
import { WalletButton, WalletBadge } from '@/components/wallet/WalletButton';
import AssessmentResult from '@/components/AssessmentResult';
import { ArrowLeft, ArrowRight, Bot, CircleCheck, CircleX, GraduationCap, Loader2, Lock, RefreshCw, TriangleAlert, Zap } from 'lucide-react';

interface TheoryQ {
  id: string;
  question: string;
  options: string[];
  difficulty?: string;
  concept?: string;
}

interface MintState {
  mintStatus: 'none' | 'pending' | 'submitted' | 'minted' | 'failed';
  mintError?: string | null;
  txHash?: string | null;
  tokenId?: string | null;
  explorerUrl?: string | null;
  verifyUrl?: string;
}
interface Assignment {
  title: string; description: string; track: string; requirements: string[]; checkpoints: string[]; hint: string; starterIdea: string; sandboxHint: string;
}

function truncateAddr(addr: string) {
  if (!addr) return '';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function QuizView({ sourceId, workspaceId }: { sourceId: string; workspaceId: string }) {
  const [phase, setPhase] = useState<'idle'|'generating'|'pledge'|'taking'|'submitting'|'result'>('idle');
  const [topic, setTopic] = useState('');
  const [isCoding, setIsCoding] = useState(false);
  const [honor, setHonor] = useState('');
  const [proctor, setProctor] = useState('');
  const [questions, setQuestions] = useState<TheoryQ[]>([]);
  const [assignment, setAssignment] = useState<Assignment|null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [honorAccepted, setHonorAccepted] = useState(false);
  const [quizId, setQuizId] = useState<string | null>(null);
  const [assignmentPassed, setAssignmentPassed] = useState<boolean|undefined>(undefined);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string|null>(null);
  const [currentQ, setCurrentQ] = useState(0);
  const [showExplanations, setShowExplanations] = useState(false);

  // wallet via shared hook (replaces local MetaMask logic)
  const { walletAddress, linkedWallet, walletVerified, linking, linkWallet, error: walletError } = useWallet();
  const [minting, setMinting] = useState(false);
  const [mintError, setMintError] = useState<string | null>(null);
  const [mintState, setMintState] = useState<MintState | null>(null);
  const pollRef = useRef<number | null>(null);
  useEffect(() => () => { if (pollRef.current) window.clearTimeout(pollRef.current); }, []);

  // ── GitHub auto-reader state ──────────────────────────────────────
  const [repoUrl, setRepoUrl] = useState('');
  const [scanState, setScanState] = useState<'idle'|'scanning'|'done'|'error'>('idle');
  const [scanEvents, setScanEvents] = useState<any[]>([]);
  const [scanResult, setScanResult] = useState<any|null>(null);
  const [scanError, setScanError] = useState<string|null>(null);
  const [myRepos, setMyRepos] = useState<{name:string, fullName:string, url:string, private:boolean}[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);

  const loadMyRepos = async () => {
    setLoadingRepos(true);
    try {
      const r = await fetch('/api/github-repos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
      const d = await r.json();
      if (r.ok && Array.isArray(d.repos)) setMyRepos(d.repos);
      else if (!r.ok) setScanError(d.error || 'Failed to load repos — sign in with GitHub or paste URL manually');
    } catch (e:any) { setScanError(e?.message || 'Failed to load repos'); }
    finally { setLoadingRepos(false); }
  };

  const startScan = useCallback(async () => {
    if (!repoUrl.trim() || !assignment || !quizId) { setScanError('Enter a GitHub repo URL (https://github.com/owner/repo)'); return; }
    if (!/^https:\/\/github\.com\/[^\/]+\/[^\/]+/.test(repoUrl.trim())) { setScanError('Invalid GitHub URL — use https://github.com/owner/repo'); return; }
    setScanState('scanning'); setScanError(null); setScanEvents([]); setScanResult(null); setAssignmentPassed(undefined);
    try {
      const res = await fetch('/api/assess-repo/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: repoUrl.trim().replace(/\/+$/, ''), quizId }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(()=>({error:'Scan failed to start'}));
        throw new Error(err.error || `Scan failed (${res.status})`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split('\n\n');
        buffer = chunks.pop() || '';
        for (const chunk of chunks) {
          if (!chunk.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(chunk.slice(6));
            setScanEvents(prev => [...prev, data]);
            if (data.type === 'result' && data.data) {
              setScanResult(data.data);
              setAssignmentPassed(!!data.data.passed);
              setScanState('done');
            }
            if (data.type === 'error') {
              setScanError(data.message || 'Scan error');
              setScanState('error');
            }
          } catch {}
        }
      }
      // if stream ended without result but no error
      setScanState(prev => prev === 'scanning' ? 'done' : prev);
    } catch (e:any) {
      setScanError(e?.message || 'Scan failed');
      setScanState('error');
    }
  }, [repoUrl, assignment, quizId]);

  const resetScan = () => {
    setScanState('idle'); setScanEvents([]); setScanResult(null); setScanError(null); setAssignmentPassed(undefined);
  };

  const generate = useCallback(async () => {
    setPhase('generating'); setError(null);
    try {
      const r = await fetch('/api/quiz/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceId, scope: 'entire', includeNotes: true, numQuestions: 12 }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Generate failed');
      setQuizId(d.quizId || null);
      setQuestions(d.theoryQuiz || []); setAssignment(d.assignment || null);
      setResult(null); setMintState(null); setMintError(null);
      setTopic(d.topic || ''); setIsCoding(!!d.isCodingTopic);
      setHonor(d.honorPledge || ''); setProctor(d.proctoringNotice || '');
      setAnswers({}); setCurrentQ(0); setAssignmentPassed(undefined);
      resetScan(); setRepoUrl(''); setMyRepos([]);
      setPhase('pledge');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed'); setPhase('idle');
    }
  }, [sourceId]);

  const submit = async () => {
    if (!honorAccepted) { setError('You must accept the honor pledge to submit.'); return; }
    if (!quizId) { setError('Generate a quiz first.'); return; }
    setPhase('submitting'); setError(null);
    try {
      const ans: Record<string, number> = {};
      for (const q of questions) ans[q.id] = answers[q.id] ?? -1;
      const r = await fetch('/api/quiz/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quizId, answers: ans, honorAccepted: true }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Submit failed');
      setResult(d);
      setMintState(d.badge ? { mintStatus: d.badge.mintStatus || 'none' } : null);
      setMintError(null);
      setPhase('result');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submit failed'); setPhase('taking');
    }
  };

  const pollMint = useCallback((badgeId: string, startedAt: number) => {
    pollRef.current = window.setTimeout(async () => {
      try {
        const r = await fetch(`/api/badges/${badgeId}/mint`, { cache: 'no-store' });
        const d = await r.json();
        if (r.ok) {
          setMintState(d);
          if (d.mintStatus === 'submitted' && Date.now() - startedAt < 3 * 60_000) pollMint(badgeId, startedAt);
          if (d.mintStatus === 'failed') setMintError(d.mintError || 'Mint failed. You can retry.');
          return;
        }
      } catch {}
      if (Date.now() - startedAt < 3 * 60_000) pollMint(badgeId, startedAt);
    }, 4000);
  }, []);

  const mint = async () => {
    const badgeId = result?.badge?.id;
    if (!result?.certificateEligible || !badgeId) return;
    if (!walletVerified || !linkedWallet) {
      setMintError('Verify your wallet first (one signature, no gas).');
      return;
    }
    try {
      setMinting(true);
      setMintError(null);
      const r = await fetch(`/api/badges/${badgeId}/mint`, { method: 'POST' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Mint failed');
      setMintState(d);
      pollMint(badgeId, Date.now());
    } catch (e) {
      setMintError(e instanceof Error ? e.message : 'Mint failed');
    } finally {
      setMinting(false);
    }
  };

  const allAnswered = questions.length>0 && questions.every(q => typeof answers[q.id]==='number' && answers[q.id]>=0);
  const answeredCount = Object.keys(answers).length;
  const hasMetaMask = typeof window !== 'undefined' && !!(window as unknown as { ethereum?: unknown }).ethereum;
  const mintStatus = mintState?.mintStatus ?? 'none';
  const walletReady = Boolean(walletVerified && linkedWallet);

  if (phase==='generating') return (
    <div className="flex flex-col items-center justify-center py-16 gap-3">
      <span className="spinner"/>
      <p className="text-sm text-fg-3">Building certification quiz from entire content (Coursera-style, anti-cheat)…</p>
    </div>
  );

  if (phase==='idle') return (
    <div className="max-w-3xl space-y-4">
      <div className="flex items-center justify-between">
        <WalletBadge />
        <span className="text-xs text-fg-3 hidden sm:inline">A verified wallet is needed to mint the certificate</span>
      </div>
      <div className="bg-surface rounded-lg border border-line p-8 text-center">
        <div className="empty-state-icon mx-auto mb-4"><GraduationCap className="size-4" strokeWidth={1.75} /></div>
        <h3 className="text-base font-semibold tracking-tight text-fg mb-1">Certification quiz — entire content</h3>
        <p className="text-sm text-fg-2 leading-relaxed mb-5 max-w-xl mx-auto">Final quiz gating a blockchain certificate. Covers the <b className="font-medium text-fg">entire source</b> (all chunks/pages) + your notes. Coding topics add a practical assignment <b className="font-medium text-fg">auto-verified via GitHub Reader</b>; theory is Coursera-style with honor pledge + anti-cheating. Pass at <b className="font-medium text-fg">≥80%</b> to mint.</p>
        <button onClick={generate} className="btn btn-primary btn-lg">Generate certification quiz</button>
        <div className="mt-6 pt-5 border-t border-line flex flex-col items-center gap-2">
          <p className="text-xs text-fg-3">New here? Link your wallet now — required for certificate minting</p>
          <WalletButton variant="compact" labelConnect="Link MetaMask" />
        </div>
      </div>
      {error && <div className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{error}</div>}
    </div>
  );

  if (phase==='pledge') return (
    <div className="max-w-3xl space-y-4">
      <div className="flex items-center justify-between bg-surface border border-line rounded-md px-3 py-2">
        <span className="text-xs font-medium text-fg-2">Wallet status</span>
        <WalletButton variant="compact" labelConnect="Connect MetaMask" />
      </div>
      <div className="bg-surface rounded-lg border border-line p-5">
        <p className="text-xs font-medium text-fg-3 mb-2">Honor pledge</p>
        <p className="text-sm text-fg leading-relaxed">{honor}</p>
        <p className="text-xs text-fg-2 mt-2">{proctor}</p>
        <div className="mt-4 pt-4 border-t border-line">
          <p className="text-xs text-fg-2"><b className="font-medium text-fg">System:</b> This exam is proctored by prompt — AI must not reveal answers; hints only. Copy-paste and external AI are not allowed. Answers are graded on the server and each quiz can be submitted once.</p>
        </div>
        <label className="flex items-center gap-2 mt-4 text-sm font-medium text-fg cursor-pointer">
          <input type="checkbox" checked={honorAccepted} onChange={e=>setHonorAccepted(e.target.checked)} /> I accept the honor pledge and will not cheat.
        </label>
      </div>
      <div className="bg-surface rounded-lg border border-line p-5">
        <p className="text-sm font-semibold text-fg mb-1">{topic} {isCoding ? '· Coding topic — assignment + GitHub auto-verify' : '· Theory only'}</p>
        <p className="text-xs text-fg-3 mb-4 tabular-nums">{questions.length} MCQs · 80% to pass {isCoding && '· + practical must pass via GitHub Reader'}</p>
        {!walletAddress && <p className="flex items-start gap-2 text-xs text-warn bg-warn-soft border border-warn/25 rounded-sm px-3 py-2 mb-4"><TriangleAlert className="size-4 shrink-0" strokeWidth={1.75} /><span>Link MetaMask now — you’ll need it to mint after passing. <span className="hidden sm:inline">You can also link later from Dashboard or TopBar.</span></span></p>}
        <div className="flex gap-2">
          <button onClick={()=>{ if(!honorAccepted) { setError('Accept pledge to start'); return; } setPhase('taking');}} disabled={!honorAccepted} className="btn btn-primary btn-lg flex-1">Start exam <ArrowRight className="size-4" strokeWidth={1.75} /></button>
          <button onClick={()=>setPhase('idle')} className="btn btn-secondary btn-lg">Back</button>
        </div>
      </div>
      {error && <div className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{error}</div>}
    </div>
  );

  if (phase==='result' && result) return (
    <div className="max-w-3xl space-y-4">
      <div className="rounded-lg border border-line bg-surface p-6 text-center">
        <div className={`mx-auto mb-3 flex size-9 items-center justify-center rounded-md ${result.passed ? 'bg-success-soft text-success' : 'bg-warn-soft text-warn'}`}>{result.passed ? <CircleCheck className="size-4" strokeWidth={1.75} /> : <Zap className="size-4" strokeWidth={1.75} />}</div>
        <p className={`text-lg font-semibold tracking-tight tabular-nums ${result.passed ? 'text-success' : 'text-warn'}`}>{result.finalScore}% — {result.passed ? 'Certified!' : 'Not yet'}</p>
        <p className="text-xs text-fg-3 mt-1 tabular-nums">Theory {result.theoryScore}% · {result.correct}/{result.total} · {result.assignmentGate !== 'not_required' ? `Assignment: ${result.assignmentGate}` : ''} · Threshold 80%</p>
        <p className="text-sm text-fg-2 mt-2">{result.message}</p>

        {result.certificateEligible && result.badge && (
          <div className="mt-5 text-left">
            {mintStatus === 'minted' ? (
              <div className="rounded-md border border-success/25 bg-success-soft px-4 py-3 text-xs text-success space-y-1">
                <p className="font-medium flex items-center gap-1.5"><CircleCheck className="size-4" strokeWidth={1.75} /> Credential minted{mintState?.tokenId ? ` · token #${mintState.tokenId}` : ''}</p>
                <div className="flex flex-wrap gap-3">
                  {mintState?.explorerUrl && <a href={mintState.explorerUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">View transaction →</a>}
                  <a href={`/verify/${result.badge.id}`} className="underline underline-offset-2">Public verification page →</a>
                </div>
              </div>
            ) : mintStatus === 'pending' || mintStatus === 'submitted' ? (
              <div className="rounded-md border border-line bg-raised px-4 py-3 text-xs text-fg-2 space-y-1">
                <p className="font-medium text-fg flex items-center gap-2"><span className="spinner" /> Transaction submitted — waiting for confirmation…</p>
                {mintState?.explorerUrl && <a href={mintState.explorerUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 text-fg-2">Track on block explorer →</a>}
                <p className="text-xs text-fg-3">You can leave this page — the status also appears in your Passport.</p>
              </div>
            ) : (
              <div className="rounded-md border border-line bg-raised p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-fg">Your certificate is ready to mint</p>
                  <WalletBadge />
                </div>
                {walletReady ? (
                  <div className="flex items-center gap-2 rounded-sm border border-success/25 bg-success-soft px-3 py-2.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-success shrink-0" />
                    <span className="font-mono text-xs text-fg flex-1 truncate" title={linkedWallet ?? ''}>Verified wallet {truncateAddr(linkedWallet ?? '')}</span>
                  </div>
                ) : walletAddress ? (
                  <div className="rounded-sm border border-warn/25 bg-warn-soft px-3 py-2.5 space-y-2">
                    <p className="text-xs text-warn">Prove you own {truncateAddr(walletAddress)} by signing a message. It costs no gas.</p>
                    <button onClick={() => { void linkWallet(); }} disabled={linking} className="btn btn-secondary btn-sm">
                      {linking ? 'Waiting for signature…' : 'Verify wallet'}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {!hasMetaMask && (
                      <div className="rounded-sm border border-warn/25 bg-warn-soft px-3 py-2.5 flex items-center justify-between gap-3">
                        <p className="text-xs text-warn">No browser wallet detected.</p>
                        <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm shrink-0">Install MetaMask →</a>
                      </div>
                    )}
                    <WalletButton variant="card" labelConnect="Connect wallet" />
                  </div>
                )}
                {(mintError || walletError) && <p className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{mintError || walletError}</p>}
                <button
                  onClick={mint}
                  disabled={minting || !walletReady}
                  className="btn btn-primary btn-lg w-full"
                >
                  {minting ? (<><Loader2 className="size-4 animate-spin" strokeWidth={1.75} /> Submitting…</>) : mintStatus === 'failed' ? 'Retry mint' : 'Mint on-chain credential'}
                </button>
                <p className="text-xs text-fg-3">LearnLoop pays the gas. The credential is soulbound (non-transferable) and links to a public verification page.</p>
              </div>
            )}
          </div>
        )}

        <div className="flex gap-2 justify-center mt-4 flex-wrap">
          {!result.certificateEligible && (
            <span className="text-xs text-fg-3 self-center">Score ≥80% required for a certificate</span>
          )}
          <button onClick={() => { void generate(); }} className="btn btn-secondary">Take a new quiz</button>
        </div>
      </div>
      <div className="bg-surface rounded-lg border border-line p-4">
        <div className="flex items-center justify-between mb-3">
          <p className="text-sm font-semibold text-fg">Question breakdown</p>
          <button onClick={()=>setShowExplanations(v=>!v)} className="btn btn-ghost btn-sm">{showExplanations?'Hide':'Show'} explanations</button>
        </div>
        <div className="space-y-2 max-h-[420px] overflow-y-auto">
          {result.results?.map((r:any, i:number)=>(
            <div key={i} className={`p-3 rounded-md border ${r.isCorrect?'bg-success-soft border-success/20':'bg-danger-soft border-danger/20'}`}>
              <p className="text-sm font-medium text-fg mb-1">{i+1}. {r.question}</p>
              <p className="text-xs text-fg-2 flex items-center gap-1.5">Your answer: {r.userAnswer>=0 ? (r.options?.[r.userAnswer] ?? '—') : '—'} {r.isCorrect?<CircleCheck className="size-3.5 text-success" strokeWidth={1.75} />:<CircleX className="size-3.5 text-danger" strokeWidth={1.75} />}</p>
              {!r.isCorrect && <p className="text-xs text-success mt-0.5">Correct: {r.options?.[r.correctIndex] ?? '—'}</p>}
              {showExplanations && <p className="text-xs text-fg-2 mt-1.5">{r.explanation}</p>}
            </div>
          ))}
        </div>
      </div>
      {scanResult && (
        <div className="bg-surface rounded-lg border border-line p-4">
          <p className="text-sm font-semibold text-fg mb-3">GitHub auto-reader — last verification</p>
          <AssessmentResult result={scanResult} />
        </div>
      )}
      {assignment && (
        <div className="bg-surface rounded-lg border border-line p-4">
          <p className="text-sm font-semibold text-fg mb-1">Assignment (for certification)</p>
          <p className="text-sm text-fg-2">{assignment.title} — {assignment.track}</p>
          <p className="text-xs text-fg-3 mt-2">Sandbox hint: {assignment.sandboxHint}</p>
        </div>
      )}
    </div>
  );

  // Taking phase
  const q = questions[currentQ];
  return (
    <div className="max-w-3xl space-y-4">
      <div className="bg-surface rounded-lg border border-line px-4 py-3 flex items-center gap-3 flex-wrap">
        <span className="text-xs text-fg-2 tabular-nums">{topic} · {answeredCount}/{questions.length} answered</span>
        <div className="progress-track flex-1 max-w-[200px]"><div className="progress-fill" style={{width:`${questions.length? (answeredCount/questions.length)*100:0}%`}}/></div>
        <span className="chip">80% to certify · Anti-cheat on</span>
        <WalletBadge />
        <label className="flex items-center gap-1.5 text-xs text-fg-2"><input type="checkbox" checked={honorAccepted} onChange={e=>setHonorAccepted(e.target.checked)}/> Honor</label>
      </div>

      {isCoding && assignment && (
        <div className="bg-surface rounded-lg border border-line p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-fg mb-1">Practical assignment — {assignment.title} ({assignment.track})</p>
              <p className="text-sm text-fg-2">{assignment.description}</p>
            </div>
            <span className={`chip shrink-0 ${assignmentPassed===true ? 'chip-success' : assignmentPassed===false ? 'chip-danger' : ''}`}>
              {assignmentPassed===true ? 'Verified' : assignmentPassed===false ? 'Failed' : 'Not verified'}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div><p className="font-medium text-fg mb-1.5">Requirements</p><ul className="list-disc pl-4 text-fg-2 space-y-0.5">{assignment.requirements.map((r,i)=><li key={i}>{r}</li>)}</ul></div>
            <div><p className="font-medium text-fg mb-1.5">Checkpoints</p><ul className="list-disc pl-4 text-fg-2 space-y-0.5">{assignment.checkpoints.map((c,i)=><li key={i}>{c}</li>)}</ul></div>
          </div>
          <div className="p-3 rounded-md bg-raised border border-line">
            <p className="text-xs text-fg-2"><b className="font-medium text-fg">No production app?</b> {assignment.sandboxHint || 'Use the Sandbox tab to build and run — you can code directly there.'}</p>
            <p className="text-xs text-fg-3 mt-1">Hint: {assignment.hint} • Starter: {assignment.starterIdea}</p>
          </div>

          {/* ── Auto GitHub Reader ─────────────────────────────────── */}
          <div className="border-t border-line pt-4 space-y-3">
            <div className="flex items-center gap-2">
              <Bot className="size-4 text-fg-2" strokeWidth={1.75} />
              <p className="text-sm font-medium text-fg">Auto GitHub reader — verify assignment</p>
            </div>
            <p className="text-xs text-fg-2">Paste your repo URL. We read the latest commit on the default branch, run security and keyword checks, then grade against the requirements. The result is pinned to that commit.</p>
            <div className="flex gap-2">
              <input
                value={repoUrl}
                onChange={e=>setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repo"
                className="input flex-1 h-8 text-xs"
              />
              <button onClick={startScan} disabled={scanState==='scanning' || !repoUrl.trim()} className="btn btn-secondary">
                {scanState==='scanning' ? <><Loader2 className="size-4 animate-spin" strokeWidth={1.75} /> Scanning…</> : 'Verify →'}
              </button>
            </div>
            <div className="flex gap-2 flex-wrap">
              <button onClick={loadMyRepos} disabled={loadingRepos} className="btn btn-ghost btn-sm">
                {loadingRepos ? 'Loading…' : <><RefreshCw className="size-3.5" strokeWidth={1.75} /> Load my GitHub repos</>}
              </button>
              {scanState!=='idle' && <button onClick={resetScan} className="btn btn-ghost btn-sm">Reset</button>}
              <button type="button" onClick={() => { window.location.href = `/api/auth/github?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`; }} className="btn btn-ghost btn-sm">Connect GitHub →</button>
            </div>
            {myRepos.length>0 && (
              <div className="flex flex-wrap gap-1.5 max-h-20 overflow-auto">
                {myRepos.slice(0,8).map(r=>(
                  <button key={r.fullName} onClick={()=>setRepoUrl(r.url)} className={`inline-flex items-center gap-1 text-xs px-2 py-1 rounded-sm border transition-colors ${repoUrl===r.url ? 'bg-accent-soft text-fg border-accent' : 'bg-raised text-fg-2 border-line hover:border-line-strong hover:text-fg'}`}>{r.fullName}{r.private?<Lock className="size-3" strokeWidth={1.75} />:null}</button>
                ))}
              </div>
            )}
            {scanError && <p className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{scanError}</p>}
            {scanState==='scanning' && scanEvents.length>0 && (
              <div className="rounded-md bg-raised border border-line p-3 space-y-1 max-h-40 overflow-auto font-mono">
                {scanEvents.slice(-12).map((ev,i)=>(
                  <div key={i} className="text-[11px] text-fg-2 flex items-center gap-1.5">
                    {ev.type==='init' && <span>Repo {ev.repoOwner}/{ev.repoName}</span>}
                    {ev.type==='tree_start' && <span>Fetching file tree…</span>}
                    {ev.type==='commit' && <span>{ev.branch} @ <span className="font-mono">{String(ev.sha).slice(0,7)}</span></span>}
                    {ev.type==='deterministic' && <span>Keyword checks: {ev.checks?.filter((c:any)=>c.status==='found').length ?? 0} found, {ev.checks?.filter((c:any)=>c.status==='missing').length ?? 0} missing</span>}
                    {ev.type==='file_found' && <span className="text-fg-3">{ev.path} <span className="opacity-60">({ev.size}b)</span></span>}
                    {ev.type==='security_start' && <span>Security scan…</span>}
                    {ev.type==='security_check' && <span className={ev.status==='pass'?'text-success':ev.status==='fail'?'text-danger':'text-warn'}>{ev.status==='pass'?'✓':ev.status==='fail'?'✗':'!'} {ev.check}: {ev.message}</span>}
                    {ev.type==='checkpoint_start' && <span className="text-accent-fg">Checking {ev.index+1}. {ev.requirement?.slice(0,60)}</span>}
                    {ev.type==='ai_start' && <span>AI grading…</span>}
                    {ev.type==='ai_done' && <span className="text-success">✓ AI done</span>}
                    {ev.type==='tree_done' && <span>✓ {ev.count} files fetched</span>}
                  </div>
                ))}
              </div>
            )}
            {scanResult && (
              <div className="space-y-2">
                <div className={`px-3 py-2 rounded-sm border text-xs font-medium text-center tabular-nums ${scanResult.passed ? 'bg-success-soft border-success/25 text-success' : 'bg-danger-soft border-danger/25 text-danger'}`}>
                  {scanResult.passed ? `Passed — ${scanResult.score}% — practical cleared for certificate` : `Needs work — ${scanResult.score}% — fix gaps below`}
                </div>
                <AssessmentResult result={scanResult} />
              </div>
            )}
          </div>
        </div>
      )}

      {q && (
        <div className="bg-surface rounded-lg border border-line p-6">
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs text-fg-3 tabular-nums">Question {currentQ+1} / {questions.length} · {q.difficulty} · {q.concept}</span>
          </div>
          <p className="text-base font-medium text-fg leading-snug mb-5">{q.question}</p>
          <div className="space-y-2">
            {q.options.map((opt,i)=>(
              <button key={i} onClick={()=>setAnswers(a=>({ ...a, [q.id]: i}))} className={`w-full text-left px-4 py-3 rounded-md border text-sm transition-colors duration-150 flex items-start gap-3 ${answers[q.id]===i ? 'bg-accent-soft text-fg border-accent' : 'bg-surface text-fg-2 border-line hover:bg-hover hover:text-fg'}`}>
                <span className={`shrink-0 font-medium tabular-nums ${answers[q.id]===i ? 'text-accent-fg' : 'text-fg-3'}`}>{String.fromCharCode(65+i)}</span><span>{opt}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 mt-6 pt-5 border-t border-line">
            <button onClick={()=>setCurrentQ(v=>Math.max(0,v-1))} disabled={currentQ===0} className="btn btn-secondary"><ArrowLeft className="size-4" strokeWidth={1.75} /> Prev</button>
            <button onClick={()=>setCurrentQ(v=>Math.min(questions.length-1,v+1))} disabled={currentQ===questions.length-1} className="btn btn-secondary">Next <ArrowRight className="size-4" strokeWidth={1.75} /></button>
            <div className="ml-auto flex gap-2">
              <button onClick={submit} disabled={!allAnswered || !honorAccepted || phase==='submitting' || scanState==='scanning'} title={isCoding && assignmentPassed!==true ? 'Without a passing repo check your score is capped below the certificate threshold' : ''} className="btn btn-primary tabular-nums">Submit for certificate {phase==='submitting' ? '…' : `(${answeredCount}/${questions.length})`}</button>
            </div>
          </div>
          {isCoding && assignmentPassed===undefined && <p className="text-xs text-warn mt-3 text-center">Verify your assignment above first. Without a passing repo check the score is capped at 79% (no certificate).</p>}
          {isCoding && assignmentPassed===false && <p className="text-xs text-danger mt-3 text-center">Assignment not passed — you cannot mint until practical ≥70%. Fix and re-verify.</p>}
          <p className="text-xs text-fg-3 mt-3 text-center">Answers are graded on the server. Options are shuffled per attempt; each quiz can be submitted once.</p>
        </div>
      )}

      {/* Question navigator */}
      <div className="bg-surface rounded-lg border border-line p-3">
        <div className="flex flex-wrap gap-1.5">
          {questions.map((qq,i)=>(
            <button key={qq.id} onClick={()=>setCurrentQ(i)} className={`size-7 rounded-sm text-xs font-medium tabular-nums border transition-colors ${i===currentQ ? 'bg-accent-soft text-fg border-accent' : typeof answers[qq.id]==='number' ? 'bg-raised text-fg border-line-strong' : 'bg-surface text-fg-3 border-line hover:bg-hover'}`}>{i+1}</button>
          ))}
        </div>
      </div>

      {error && <div className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{error}</div>}
      <p className="text-xs text-center text-fg-3">If you ask AI for answers during this quiz, it should give hints only — not direct solutions.</p>
    </div>
  );
}
