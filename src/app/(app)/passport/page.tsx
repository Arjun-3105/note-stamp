"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth, useUser } from "@clerk/nextjs";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, ArrowRight, ArrowUpRight, Award, BadgeCheck, BookOpen, Check, CheckCircle2, Circle, CircleAlert, Copy, FileText, Hexagon, LoaderCircle, Medal, TrendingUp, Trophy } from "lucide-react";
import { Badge, badgeMintStatus } from "@/components/badges/PassportView";
import { useWallet } from "@/hooks/useWallet";

const CHAIN_NAMES: Record<number, string> = { 1: "Ethereum", 11155111: "Sepolia", 137: "Polygon", 80002: "Polygon Amoy", 8453: "Base", 84532: "Base Sepolia" };
const EXPLORERS: Record<number, string> = { 1: "https://etherscan.io", 11155111: "https://sepolia.etherscan.io", 137: "https://polygonscan.com", 80002: "https://amoy.polygonscan.com", 8453: "https://basescan.org", 84532: "https://sepolia.basescan.org" };
const networkName = (b: Badge) => (b.chainId ? CHAIN_NAMES[b.chainId] ?? `Chain ${b.chainId}` : "—");
const contractUrl = (b: Badge) => (b.chainId && b.contractAddress && EXPLORERS[b.chainId] ? `${EXPLORERS[b.chainId]}/address/${b.contractAddress}` : null);
const verifyPath = (b: Badge) => `/verify/${b.$id}`;
const POLL_MS = 4000;
const POLL_LIMIT_MS = 3 * 60_000;

type Tab = "all"|"earned"|"ready"|"progress";

export default function PassportPage() {
  const { userId } = useAuth();
  const { user } = useUser();
  const [badges, setBadges] = useState<Badge[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string|null>(null);
  const [mintingId, setMintingId] = useState<string|null>(null);
  const [tab, setTab] = useState<Tab>("all");
  const [selected, setSelected] = useState<Badge|null>(null);
  const [progressSummary, setProgressSummary] = useState<{doneTopics:number;totalTopics:number;doneChunks:number;totalChunks:number;donePages:number;totalPages:number}|null>(null);
  const [recentActivity, setRecentActivity] = useState<{icon:string; text:string; time:string}[]>([]);
  const [needsWallet, setNeedsWallet] = useState(false);
  const { walletAddress, walletVerified, linkedWallet, linking, linkWallet } = useWallet();
  const pollTimers = useRef<Record<string, number>>({});
  useEffect(() => () => { Object.values(pollTimers.current).forEach(t => window.clearTimeout(t)); }, []);

  const pollBadge = useCallback((badgeId: string, startedAt = Date.now()) => {
    if (pollTimers.current[badgeId]) window.clearTimeout(pollTimers.current[badgeId]);
    pollTimers.current[badgeId] = window.setTimeout(async () => {
      delete pollTimers.current[badgeId];
      let keepGoing = true;
      try {
        const r = await fetch(`/api/badges/${badgeId}/mint`, { cache: "no-store" });
        if (r.ok) {
          const d = await r.json();
          setBadges(prev => prev.map(b => b.$id === badgeId ? { ...b, ...d, $id: b.$id, mintStatus: d.mintStatus, tokenId: d.tokenId ?? b.tokenId, txHash: d.txHash ?? b.txHash, explorerUrl: d.explorerUrl ?? b.explorerUrl } : b));
          keepGoing = d.mintStatus === "submitted" || d.mintStatus === "pending";
        }
      } catch {}
      if (keepGoing && Date.now() - startedAt < POLL_LIMIT_MS) pollBadge(badgeId, startedAt);
    }, POLL_MS);
  }, []);

  useEffect(()=>{ if(!userId) return;
    fetch("/api/badges").then(r=>r.ok?r.json():Promise.reject("Could not load your credentials")).then(d=>{
      const list: Badge[] = d.badges||[];
      setBadges(list);
      list.filter(b => b.mintStatus === "submitted" || b.mintStatus === "pending").forEach(b => pollBadge(b.$id));
    }).catch(e=>setError(String(e))).finally(()=>setLoading(false));
    fetch("/api/progress").then(r=>r.ok?r.json():null).then(d=>{
      if(!d?.progresses) return;
      let done=0,total=0, doneC=0,totalC=0, doneP=0,totalP=0;
      for(const p of d.progresses){ done+=(p.completedTopics||[]).length; total+=p.totalTopics||0; doneC+=(p.completedChunks||[]).length; totalC+=p.totalChunks||0; doneP+=(p.completedPages||[]).length; totalP+=p.totalPages||0; }
      setProgressSummary({doneTopics:done,totalTopics:total, doneChunks:doneC,totalChunks:totalC, donePages:doneP,totalPages:totalP});
    }).catch(()=>{});
    // API-backed recent activity from dashboard
    fetch("/api/dashboard").then(r=>r.ok?r.json():null).then(d=>{
      if(!d?.activity) return;
      const mapped = (d.activity as any[]).slice(0,4).map((a:any)=>{
        const time = (()=>{ try{ const diff=Date.now()-new Date(a.time).getTime(); const m=Math.floor(diff/60000); if(m<60) return `${m}m ago`; const h=Math.floor(m/60); if(h<24) return `${h}h ago`; return `${Math.floor(h/24)}d ago`; }catch{ return a.time; }})();
        if(a.type==="quiz") return {icon: a.passed?"🏆":"📝", text: `Quiz ${a.passed?"passed":"attempted"} • Score ${a.score}% • ${a.title||"Assessment"}`, time};
        return {icon:"📚", text:`Imported "${a.title}" (${a.sourceType||"source"})`, time};
      });
      if(mapped.length) setRecentActivity(mapped);
    }).catch(()=>{});
  },[userId, pollBadge]);

  const minted = useMemo(()=> badges.filter(b=> badgeMintStatus(b) === "minted" && !b.revokedAt), [badges]);
  const isMintable = (b: Badge) => b.type !== "micro" && !b.revokedAt && (b.score ?? 0) >= 80 && ["none","failed"].includes(badgeMintStatus(b));
  const readyToMint = useMemo(()=> badges.filter(isMintable), [badges]);
  const skillBadges = useMemo(()=> badges.filter(b=> b.type==="skill"), [badges]);
  const microBadges = useMemo(()=> badges.filter(b=> b.type==="micro"), [badges]);

  const avgMastery = useMemo(()=> {
    if(!badges.length) return 0;
    const sum = badges.reduce((s,b)=> s + ((b as any).score||0),0);
    return Math.round(sum/badges.length);
  },[badges]);

  const latest: Badge | null = useMemo(()=> {
    if(!minted.length) return skillBadges[0] || badges[0] || null;
    return [...minted].sort((a:any,b:any)=> new Date(b.mintedAt||b.createdAt).getTime() - new Date(a.mintedAt||a.createdAt).getTime())[0] as Badge;
  },[minted, skillBadges, badges]);

  const filteredSkill = useMemo(()=>{
    if(tab==="earned") return skillBadges.filter(b=> badgeMintStatus(b) === "minted");
    if(tab==="ready") return skillBadges.filter(isMintable);
    if(tab==="progress") return skillBadges.filter(b=> ["pending","submitted"].includes(badgeMintStatus(b)) || ((b.score ?? 0) < 80 && badgeMintStatus(b) !== "minted"));
    return skillBadges;
  },[tab, skillBadges]);

  const handleMint = async (badge: Badge)=>{
    if(!isMintable(badge)) return;
    if(!walletVerified || !linkedWallet){ setNeedsWallet(true); setError("Verify your wallet before minting (one signature, no gas)."); return; }
    setMintingId(badge.$id); setError(null);
    try{
      const res = await fetch(`/api/badges/${badge.$id}/mint`, {method:"POST"});
      const d = await res.json().catch(()=>({}));
      if(!res.ok){
        if(d.code === "WALLET_NOT_VERIFIED") setNeedsWallet(true);
        throw new Error(d.error||"Mint failed");
      }
      setBadges(prev => prev.map(b => b.$id === badge.$id ? { ...b, mintStatus: d.mintStatus, txHash: d.txHash ?? undefined, explorerUrl: d.explorerUrl, chainId: d.chainId, contractAddress: d.contractAddress, walletAddress: d.walletAddress, mintError: null } : b));
      pollBadge(badge.$id);
    }catch(e){ setError(e instanceof Error? e.message:String(e)); } finally{ setMintingId(null); }
  };


  if(loading){
    return <div className="flex min-h-[300px] items-center justify-center">
      <div className="spinner" />
    </div>
  }

  return (
    <div className="min-h-screen bg-canvas">
      <div className="mx-auto flex max-w-[1300px] gap-6 px-6 pb-10 pt-8">
        {/* Main */}
        <div className="min-w-0 flex-1">
          {/* Header stats */}
          <div className="mb-8">
            <h1 className="text-[22px] font-semibold tracking-tight text-fg">Achievements</h1>
            <p className="mt-1 text-sm text-fg-2">Your learning milestones, skills & verified credentials.</p>
            <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                {label:"Achievements", value:String(badges.length).padStart(2,"0"), Icon:Trophy},
                {label:"NFTs Minted", value:String(minted.length).padStart(2,"0"), Icon:Hexagon},
                {label:"Avg. Mastery", value:`${avgMastery}%`, Icon:TrendingUp},
                {label:"Badges Earned", value:String(badges.length).padStart(2,"0"), Icon:Award},
              ].map(c=>(
                <div key={c.label} className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-4">
                  <div className="flex items-center gap-2 text-xs font-medium text-fg-3">
                    <c.Icon className="size-4 text-fg-2" strokeWidth={1.75} />
                    {c.label}
                  </div>
                  <div className="stat-value">{c.value}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Skill Credentials */}
          <section className="mb-10">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2 className="text-base font-semibold tracking-tight text-fg">Skill credentials</h2>
              <div className="tabs ml-auto" role="tablist">
                {[
                  {id:"all", label:`All (${skillBadges.length})`},
                  {id:"earned", label:`Earned (${minted.filter(b=>b.type==="skill").length})`},
                  {id:"ready", label:`Ready to Mint (${skillBadges.filter(isMintable).length})`},
                  {id:"progress", label:`In Progress (${Math.max(0, skillBadges.length - minted.filter(b=>b.type==="skill").length)})`},
                ].map(t=>(
                  <button key={t.id} role="tab" aria-selected={tab===t.id} onClick={()=>setTab(t.id as Tab)} className={`tab tabular-nums ${tab===t.id ? "active" : ""}`}>{t.label}</button>
                ))}
              </div>
            </div>

            {skillBadges.length===0 ? (
              <div className="empty-state">
                <div className="empty-state-icon"><Award className="size-4" strokeWidth={1.75} /></div>
                <p className="text-sm text-fg-2">No skill credentials yet — pass a quiz to earn one.</p>
              </div>
            ) : filteredSkill.length===0 ? (
              <div className="empty-state">
                <p className="text-sm text-fg-2">No credentials in this tab.</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {filteredSkill.map(b=>{
                  const status = badgeMintStatus(b);
                  const isMinted = status === "minted" && !b.revokedAt;
                  const isPending = status === "pending" || status === "submitted";
                  const isReady = isMintable(b);
                  const score = b.score ?? 0;
                  const issued = b.mintedAt || b.createdAt;
                  return (
                    <div key={b.$id} className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-medium leading-snug text-fg">{b.title.replace("Certified: ","")}</div>
                          <div className="mt-1 text-xs tabular-nums text-fg-3">{issued ? `Issued ${new Date(issued).toLocaleDateString("en-US",{year:"numeric", month:"short", day:"numeric"})}` : "—"}</div>
                        </div>
                        <span className={`shrink-0 ${b.revokedAt || status === "failed" ? "chip chip-danger" : isMinted ? "chip chip-success" : isReady ? "chip chip-warn" : isPending ? "chip chip-accent" : "chip"}`}>
                          {isMinted && <CheckCircle2 className="size-3" strokeWidth={2} />}
                          {isPending && <LoaderCircle className="size-3 animate-spin" strokeWidth={2} />}
                          {b.revokedAt ? "Revoked" : isMinted? "Verified": isPending ? "Minting" : status === "failed" ? "Mint failed" : isReady? "Ready to mint":"In progress"}
                        </span>
                      </div>
                      <div>
                        <div className="mb-1.5 flex justify-between text-xs text-fg-3"><span>Mastery</span><span className="font-medium tabular-nums text-fg">{score}%</span></div>
                        <div className="progress-track"><div className="progress-fill" style={{width:`${score}%`}}/></div>
                      </div>
                      <div className="mt-auto">
                      {isMinted ? (
                        <div className="flex items-center justify-between gap-2">
                          <div className="truncate text-xs tabular-nums text-fg-3">{b.tokenId ? `Token #${b.tokenId}` : "Token pending"} · {networkName(b)}</div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Link href={verifyPath(b)} target="_blank" className="btn btn-ghost btn-sm">Verify <ArrowUpRight strokeWidth={1.75} /></Link>
                            <button onClick={()=> setSelected(b)} className="btn btn-secondary btn-sm">View</button>
                          </div>
                        </div>
                      ) : isPending ? (
                        <div className="flex flex-col gap-1 text-xs text-fg-3">
                          <span>Waiting for the transaction to confirm…</span>
                          {b.explorerUrl && <a href={b.explorerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-accent-fg hover:underline">Track transaction <ArrowUpRight className="size-3" strokeWidth={1.75} /></a>}
                        </div>
                      ) : isReady ? (
                        <div className="flex flex-col gap-2">
                        {status === "failed" && b.mintError && <div className="text-xs text-danger">{b.mintError}</div>}
                        <button onClick={()=> handleMint(b)} disabled={mintingId===b.$id} className="btn btn-primary btn-sm w-full">{mintingId===b.$id?"Submitting…": status === "failed" ? "Retry mint" : "Mint credential"}</button>
                        </div>
                      ) : (
                        <button onClick={()=> setSelected(b)} className="btn btn-secondary btn-sm w-full">Keep learning <ArrowRight strokeWidth={1.75} /></button>
                      )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Micro Badges */}
          <section className="mb-10">
            <div className="mb-4 flex items-center gap-2">
              <h2 className="text-base font-semibold tracking-tight text-fg">Micro badges</h2>
              <span className="text-xs tabular-nums text-fg-3">{microBadges.length} total</span>
              <Link href="#" className="btn btn-ghost btn-sm ml-auto">View all badges <ArrowRight strokeWidth={1.75} /></Link>
            </div>
            {microBadges.length===0 ? (
              <div className="empty-state">
                <div className="empty-state-icon"><Medal className="size-4" strokeWidth={1.75} /></div>
                <div className="text-sm font-medium text-fg-2">No micro badges yet</div>
                <div className="mt-1 text-xs text-fg-3">Complete sources (mark chunks/pages done, pass quiz). They appear here via <code className="rounded-sm bg-raised px-1 py-px font-mono">GET /api/badges?type=micro</code></div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {microBadges.map(m=>(
                  <div key={m.$id} className="rounded-lg border border-line bg-surface p-4">
                    <div className="text-sm font-medium text-fg">{m.title}</div>
                    <div className="mt-1 text-xs text-fg-3">{m.description?.slice(0,60)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent Activity — API-backed from GET /api/dashboard activity */}
          <section>
            <h2 className="mb-4 text-base font-semibold tracking-tight text-fg">Recent activity</h2>
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              {(recentActivity.length ? recentActivity : [
                {icon:"🏆", text: latest && badgeMintStatus(latest) === "minted" ? `You minted "${latest.title}"` : "No activity yet — complete a module", time:"—"},
              ]).map((a,i,arr)=>(
                <div key={i} className={`flex items-center gap-3 px-4 py-3 ${i<arr.length-1 ? "border-b border-line" : ""}`}>
                  <ActivityIcon icon={a.icon} />
                  <div className="flex-1 text-sm text-fg-2">{a.text}</div>
                  <div className="text-xs tabular-nums text-fg-3">{a.time}</div>
                </div>
              ))}
              <div className="border-t border-line p-2 text-center">
                <Link href="/dashboard" className="btn btn-ghost btn-sm">View all activity <ArrowRight strokeWidth={1.75} /></Link>
              </div>
            </div>
          </section>
        </div>

        {/* Right rail - Latest Credential + Certificate Preview */}
        <div className="hidden w-[340px] shrink-0 flex-col gap-4 lg:flex">
          {/* Latest Credential card */}
          {latest && (
            <div className="rounded-lg border border-line bg-surface p-4">
              <div className="mb-3 flex items-center gap-2">
                <span className="text-xs font-medium text-fg-3">Latest credential</span>
                {badgeMintStatus(latest) === "minted" && <span className="chip chip-success ml-auto"><CheckCircle2 className="size-3" strokeWidth={2} />Verified</span>}
              </div>
              <div className="text-sm font-medium leading-snug text-fg">{latest.title.replace("Certified: ","")}</div>
              <div className="mt-4 mb-1.5 flex justify-between text-xs text-fg-3"><span>Mastery</span><span className="font-medium tabular-nums text-fg">{latest.score ?? 0}%</span></div>
              <div className="progress-track"><div className="progress-fill" style={{width:`${latest.score ?? 0}%`}}/></div>
              <div className="mt-3 flex justify-between text-xs tabular-nums text-fg-3">
                <span>{badgeMintStatus(latest) === "minted" ? `Minted on ${networkName(latest)}` : "Not minted yet"}</span><span>{latest.tokenId ? `#${latest.tokenId}` : ""}</span>
              </div>
              <button onClick={()=> setSelected(latest)} className="btn btn-secondary btn-sm mt-4 w-full">View credential</button>
            </div>
          )}

          {/* Inline certificate preview when selected (mobile slide-over alternative) */}
          {selected && (
            <div className="sticky top-4 rounded-lg border border-line bg-surface p-4">
              <button onClick={()=> setSelected(null)} className="btn btn-ghost btn-sm mb-3 -ml-2"><ArrowLeft strokeWidth={1.75} />Back to achievements</button>
              <CertificateCard badge={selected} userName={user?.fullName || user?.firstName || "ARJUN CHAUDHARY"} />
            </div>
          )}
        </div>
      </div>

      {/* Full-screen certificate modal for desktop */}
      <AnimatePresence>
        {selected && (
          <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} className="backdrop fixed inset-0 z-50 flex justify-end" onClick={()=> setSelected(null)}>
            <motion.div initial={{x:400}} animate={{x:0}} exit={{x:400}} transition={{type:"spring", damping:28, stiffness:320}} onClick={e=>e.stopPropagation()} className="h-screen w-[560px] max-w-[95vw] overflow-y-auto border-l border-line-strong bg-canvas p-5 shadow-overlay">
              <CertificateDetail badge={selected} userName={user?.fullName || "Arjun Chaudhary"} onClose={()=> setSelected(null)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {error && <div className="mx-auto max-w-[1300px] px-6 pb-8"><div className="flex items-center gap-3 rounded-md border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
        <CircleAlert className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="flex-1">{error}</span>
        {needsWallet && !walletVerified && (walletAddress
          ? <button onClick={async()=>{ const ok = await linkWallet(); if(ok){ setNeedsWallet(false); setError(null);} }} disabled={linking} className="btn btn-primary btn-sm">{linking ? "Waiting for signature…" : "Verify wallet"}</button>
          : <span className="text-xs text-fg-2">Connect a wallet from the top bar first.</span>)}
      </div></div>}
    </div>
  );
}

function ActivityIcon({icon}:{icon:string}){
  const Icon = icon === "🏆" ? Trophy : icon === "📝" ? FileText : icon === "📚" ? BookOpen : Award;
  return (
    <div className="grid size-7 shrink-0 place-items-center rounded-sm border border-line bg-raised text-fg-2">
      <Icon className="size-3.5" strokeWidth={1.75} />
    </div>
  );
}

const sectionCls = "rounded-lg border border-line bg-surface p-4";
const sectionTitleCls = "mb-3 text-sm font-semibold text-fg";
const codeCls = "rounded-sm bg-raised px-1 py-px font-mono text-[11px] text-fg-2";

function ApiBackedSkills({badge, score}:{badge:Badge, score:number}){
  const [skills, setSkills] = useState<{k:string, v:number}[]|null>(null);
  useEffect(()=>{
    const sid = (badge as any).sourceId;
    if(!sid) { setSkills(null); return; }
    fetch(`/api/sources/${sid}/content?chunkLimit=0`).then(r=>r.ok?r.json():null).then(d=>{
      // try to infer skills from chunks/roadmap; fallback to badge skill
      const skill = (badge as any).skill || "";
      if(skill) setSkills([{k: skill, v: score}]);
      else setSkills(null);
    }).catch(()=> setSkills(null));
  },[badge]);
  if(!skills) return (
    <div className={sectionCls}>
      <div className={sectionTitleCls}>Skills mastered</div>
      <div className="text-xs leading-relaxed text-fg-3">No per-skill breakdown yet — this credential is API-backed for <b className="font-medium text-fg-2">{(badge as any).skill || badge.title}</b> at {score}%. Per-topic mastery comes from <code className={codeCls}>GET /api/progress</code> + <code className={codeCls}>GET /api/badges</code>. Complete roadmap topics to populate.</div>
    </div>
  );
  return (
    <div className={sectionCls}>
      <div className={sectionTitleCls}>Skills mastered <span className="font-normal text-fg-3">· {(badge as any).skill}</span></div>
      <div className="grid grid-cols-3 gap-3">
        {skills.map(s=>(
          <div key={s.k}>
            <div className="truncate text-xs text-fg-2">{s.k}</div>
            <div className="progress-track mt-1.5"><div className="progress-fill" style={{width:`${s.v}%`}}/></div>
            <div className="mt-1 text-right text-xs tabular-nums text-fg-3">{s.v}%</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ApiBackedProof({badge, score}:{badge:Badge, score:number}){
  const [stats, setStats] = useState<{doneTopics:number;totalTopics:number}|null>(null);
  useEffect(()=>{
    fetch("/api/progress").then(r=>r.ok?r.json():null).then(d=>{
      if(!d?.progresses) return;
      let done=0,total=0;
      for(const p of d.progresses){ done+=(p.completedTopics||[]).length; total+=p.totalTopics||0; }
      setStats({doneTopics:done,totalTopics:total});
    }).catch(()=>{});
  },[]);
  const items = [
    {label:"Badge score", value:`${score}%`, note:"server-graded"},
    {label:"Topics mastered", value: stats ? `${stats.doneTopics} / ${stats.totalTopics||"—"}` : "—", note:"roadmap progress"},
    {label:"Credential", value: badgeMintStatus(badge) === "minted" ? "Minted" : "Not minted", note: badge.txHash ? "tx available" : "mint to anchor on-chain"},
  ];
  return (
    <div className={sectionCls}>
      <div className={sectionTitleCls}>Proof of learning</div>
      <div className="grid grid-cols-3 gap-3">
        {items.map(it=>(
          <div key={it.label}>
            <div className="text-xs text-fg-3">{it.label}</div>
            <div className="mt-1 text-sm font-medium tabular-nums text-fg">{it.value}</div>
            <div className="text-xs text-fg-3">{it.note}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function CertificateCard({badge, userName}:{badge:Badge, userName:string}){
  const score = badge.score ?? 0;
  const token = badge.tokenId ? `#${badge.tokenId}` : "Not minted";
  const issued = badge.mintedAt || badge.createdAt;
  return (
    <div className="rounded-md border border-line bg-raised p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-medium text-fg-3">Notestamp certificate</span>
        <BadgeCheck className="size-4 text-fg-2" strokeWidth={1.75} />
      </div>
      <div className="text-sm font-medium leading-snug text-fg">{badge.title.replace("Certified: ","")}</div>
      <div className="mt-3 text-xs text-fg-2">{userName}</div>
      <div className="mt-1 flex justify-between text-xs tabular-nums text-fg-3">
        <span>{issued ? new Date(issued).toLocaleDateString("en-US",{year:"numeric", month:"long", day:"numeric"}) : "—"} · {token}</span>
        <span className="font-medium text-fg-2">{score}% mastery</span>
      </div>
    </div>
  );
}

function DetailRow({label, children}:{label:string, children:ReactNode}){
  return (
    <div className="flex items-center justify-between gap-4 border-b border-line py-2.5 text-sm last:border-b-0">
      <span className="shrink-0 text-fg-3">{label}</span>
      <span className="min-w-0 truncate text-right text-fg">{children}</span>
    </div>
  );
}

function CertificateDetail({badge, userName, onClose}:{badge:Badge, userName:string, onClose:()=>void}){
  const score = badge.score ?? 0;
  const status = badgeMintStatus(badge);
  const onChain = status === "minted" && !badge.revokedAt;
  const token = badge.tokenId || "—";
  const tx = badge.txHash || "";
  const explorer = badge.explorerUrl || null;
  const ipfs = badge.ipfsHash || "";
  const contract = badge.contractAddress || "";
  const contractLink = contractUrl(badge);
  const network = networkName(badge);
  const mintedAt = badge.mintedAt || null;
  const [copied, setCopied] = useState(false);
  const verifyUrl = typeof window !== "undefined" ? `${window.location.origin}${verifyPath(badge)}` : verifyPath(badge);
  const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=120x120&data=${encodeURIComponent(verifyUrl)}`;
  const share = async () => {
    try { await navigator.clipboard.writeText(verifyUrl); setCopied(true); setTimeout(()=>setCopied(false), 2000); } catch {}
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <button onClick={onClose} className="btn btn-ghost btn-sm -ml-2"><ArrowLeft strokeWidth={1.75} />Back to achievements</button>
        {badge.revokedAt ? <span className="chip chip-danger ml-auto">Revoked</span>
          : onChain ? <span className="chip chip-success ml-auto"><CheckCircle2 className="size-3" strokeWidth={2} />Minted on-chain</span>
          : <span className="chip chip-warn ml-auto">{status === "pending" || status === "submitted" ? "Minting" : "Not on-chain"}</span>}
      </div>

      <div className="rounded-lg border border-line bg-surface p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-fg-3">Notestamp · Certified</div>
            <div className="mt-2 text-lg font-semibold leading-snug tracking-tight text-fg">{badge.title.replace("Certified: ","")}</div>
            <div className="mt-3 text-sm text-fg-2">{userName}</div>
            <div className="mt-1 text-xs tabular-nums text-fg-3">{new Date(mintedAt || badge.createdAt).toLocaleDateString("en-US",{year:"numeric", month:"long", day:"numeric"})}{badge.tokenId ? ` · #${token}` : ""}</div>
            <div className="mt-3 text-xs tabular-nums text-fg-3">{network} · <span className="font-mono">{badge.tokenId ? `#${token}` : "off-chain"}</span> · <span className="font-medium text-fg-2">{score}% mastery</span></div>
          </div>
          <img src={qrUrl} alt="QR code linking to the public verification page" className="size-16 shrink-0 rounded-sm border border-line bg-white p-1" />
        </div>
        <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
          <button onClick={share} className="btn btn-secondary btn-sm">{copied ? <><Check strokeWidth={1.75} />Link copied</> : <><Copy strokeWidth={1.75} />Copy verify link</>}</button>
          <a href={verifyPath(badge)} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">Public page <ArrowUpRight strokeWidth={1.75} /></a>
          {explorer ? <a href={explorer} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">View on explorer <ArrowUpRight strokeWidth={1.75} /></a> : <span className="btn btn-ghost btn-sm" aria-disabled="true">No tx yet</span>}
        </div>
      </div>

      <div>
        <h3 className="mb-3 text-sm font-semibold text-fg">Credential details</h3>
        <div className="grid grid-cols-2 gap-3">
          <div className={sectionCls}>
            <div className="text-xs font-medium text-fg-3">Mastery overview</div>
            <div className="mt-3 flex items-center gap-3">
              <div className="stat-value">{score}%</div>
              <div className="flex flex-col gap-1 text-xs text-fg-2">
                <span className="flex items-center gap-1.5"><Check className="size-3 text-success" strokeWidth={2} />{score >= 80 ? "Passed threshold (≥80%)" : "Below threshold — keep learning"}</span>
                <span className="flex items-center gap-1.5"><Check className="size-3 text-success" strokeWidth={2} />Assessment score: {score}% (from badge)</span>
              </div>
            </div>
          </div>
          <div className={sectionCls}>
            <div className="text-xs font-medium text-fg-3">Verification</div>
            <div className="mt-3 flex flex-col gap-2 text-xs text-fg-2">
              <div className="flex items-center gap-1.5">{onChain ? <CheckCircle2 className="size-3.5 text-success" strokeWidth={1.75} /> : <Circle className="size-3.5 text-fg-3" strokeWidth={1.75} />} <span className="font-medium text-fg">{onChain ? "Minted on-chain" : "Not yet on-chain"}</span> <span className="text-fg-3">{network}</span></div>
              <div>Token ID <span className="rounded-sm bg-raised px-1.5 py-px font-mono text-fg">#{token}</span></div>
              <div className="flex items-center gap-1">Contract {contract ? <><span className="font-mono text-fg">{contract.slice(0,10)}…{contract.slice(-4)}</span> {contractLink && <a href={contractLink} target="_blank" rel="noreferrer" className="text-accent-fg" aria-label="View contract on explorer"><ArrowUpRight className="size-3" strokeWidth={1.75} /></a>}</> : "—"}</div>
            </div>
          </div>
        </div>
      </div>

      <ApiBackedSkills badge={badge} score={score} />
      <ApiBackedProof badge={badge} score={score} />

      <div className={sectionCls}>
        <div className="mb-1 text-sm font-semibold text-fg">On-chain record</div>
        <DetailRow label="Token ID"><span className="font-mono">#{token}</span></DetailRow>
        <DetailRow label="Network">{network}</DetailRow>
        <DetailRow label="Contract"><span className="font-mono" title={contract}>{contract ? `${contract.slice(0,8)}…` : "—"}</span></DetailRow>
        <DetailRow label="Minted on"><span className="tabular-nums">{mintedAt ? new Date(mintedAt).toLocaleDateString() : "—"}</span></DetailRow>
        <DetailRow label="Transaction"><span className="font-mono">{tx && explorer ? <a href={explorer} target="_blank" rel="noreferrer" className="text-accent-fg hover:underline">{tx.slice(0,10)}…</a> : tx ? `${tx.slice(0,10)}…` : "—"}</span></DetailRow>
        <DetailRow label="Metadata (IPFS)"><span className="font-mono text-fg-2">{ipfs ? `${ipfs.slice(0,22)}…` : "—"}</span></DetailRow>
      </div>
    </div>
  );
}
