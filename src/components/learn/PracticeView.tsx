'use client';
import { useState } from 'react';
import { ArrowRight, Compass } from 'lucide-react';

type PracticeQ = {
  question: string; type: string; options?: string[]; correctIndex?: number; expectedAnswer: string;
  difficulty: string; concept: string; chunkLabel: string;
  steps: Array<{title:string; instruction:string; hint:string}>;
  markingRubric: Array<{criterion:string; marks:number; whatToCheck:string}>;
  hints: string[]; workedSolution: string; commonMistakes: string[]; nextSuggestion: string;
};

export function PracticeView({ sourceId }: { sourceId: string }) {
  const [tab, setTab] = useState<'practice'|'prereq'>('practice');
  return (
    <div className="max-w-3xl space-y-4">
      <div className="tabs w-fit">
        <button onClick={()=>setTab('practice')} className={`tab ${tab==='practice' ? 'active' : ''}`}>Practice</button>
        <button onClick={()=>setTab('prereq')} className={`tab ${tab==='prereq' ? 'active' : ''}`}>Prerequisite check</button>
      </div>
      {tab==='practice' ? <PracticeTab sourceId={sourceId}/> : <PrereqTab sourceId={sourceId}/>}
    </div>
  );
}

function PracticeTab({ sourceId }: { sourceId: string }) {
  const [mode, setMode] = useState<'current'|'covered'|'entire'>('covered');
  const [chunkIndex, setChunkIndex] = useState(0);
  const [completed, setCompleted] = useState('0,1,2');
  const [difficulty, setDifficulty] = useState('medium');
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState<PracticeQ|null>(null);
  const [answer, setAnswer] = useState('');
  const [hintsShown, setHintsShown] = useState(0);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [verify, setVerify] = useState<any>(null);
  const [error, setError] = useState<string|null>(null);

  const generate = async () => {
    setLoading(true); setError(null); setVerify(null); setHintsShown(0);
    try {
      const completedIdx = mode==='covered' ? completed.split(',').map(s=>parseInt(s.trim())).filter(n=>!isNaN(n)) : undefined;
      const r = await fetch('/api/practice/generate', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ sourceId, mode, chunkIndex: mode==='current'?chunkIndex:undefined, completedChunkIndexes: completedIdx, difficulty })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error||'Failed');
      setQ(d.practice); setAnswer('');
    } catch(e){ setError(e instanceof Error? e.message:'Failed'); } finally{ setLoading(false); }
  };

  const submit = async () => {
    if (!q) return;
    setVerifyLoading(true); setError(null);
    try {
      // For MCQ, answer is index string; for others, free text
      let userAnswer = answer;
      if (q.type==='mcq' && q.options) {
        const idx = parseInt(answer);
        if (!isNaN(idx)) userAnswer = q.options[idx] ?? answer;
      }
      const r = await fetch('/api/practice/verify', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ sourceId, question: q.question, expectedAnswer: q.expectedAnswer, userAnswer, markingRubric: q.markingRubric, steps: q.steps, type: q.type })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error||'Verify failed');
      setVerify(d);
    } catch(e){ setError(e instanceof Error? e.message:'Verify failed'); } finally{ setVerifyLoading(false); }
  };

  return (
    <div className="space-y-4">
      <div className="bg-surface rounded-lg border border-line p-5 space-y-3">
        <p className="text-sm font-semibold text-fg">Practice — single question, step-marks, suggestive teaching</p>
        <p className="text-xs text-fg-2">Choose scope: <b className="font-medium text-fg">current chunk</b> (focus) or <b className="font-medium text-fg">covered till now</b> (cumulative) — like maths simulator with scaffolded steps.</p>
        <div className="flex flex-wrap gap-2 items-center">
          <select value={mode} onChange={e=>setMode(e.target.value as any)} className="input w-auto h-8 px-2 text-xs">
            <option value="covered">Covered till now</option>
            <option value="current">Current chunk only</option>
            <option value="entire">Entire source</option>
          </select>
          {mode==='current' && <input type="number" min={0} value={chunkIndex} onChange={e=>setChunkIndex(parseInt(e.target.value)||0)} className="input w-16 h-8 px-2 text-xs tabular-nums" />}
          {mode==='covered' && <input value={completed} onChange={e=>setCompleted(e.target.value)} placeholder="0,1,2" className="input w-24 h-8 px-2 text-xs" />}
          <select value={difficulty} onChange={e=>setDifficulty(e.target.value)} className="input w-auto h-8 px-2 text-xs">
            <option value="easy">easy</option><option value="medium">medium</option><option value="hard">hard</option>
          </select>
          <button onClick={generate} disabled={loading} className="btn btn-secondary ml-auto">{loading?'Generating…':'Generate question'}</button>
        </div>
      </div>

      {error && <div className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{error}</div>}

      {q && (
        <div className="bg-surface rounded-lg border border-line p-6 space-y-5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-fg-3">{q.concept} · {q.difficulty} · {q.type}</span>
            <span className="text-xs text-fg-3">{q.chunkLabel}</span>
          </div>
          <p className="text-base font-medium text-fg leading-snug">{q.question}</p>

          {/* Steps scaffold */}
          <div className="bg-raised rounded-md border border-line p-4">
            <p className="text-xs font-medium text-fg-2 mb-3">Steps (suggestive teaching scaffold)</p>
            <div className="space-y-2">
              {q.steps?.map((s,i)=>(
                <div key={i} className="flex gap-3 text-sm">
                  <span className="size-6 rounded-full bg-hover border border-line text-fg-2 flex items-center justify-center text-[11px] font-medium tabular-nums shrink-0">{i+1}</span>
                  <div><p className="font-medium text-fg">{s.title}</p><p className="text-fg-2">{s.instruction}</p><p className="text-xs text-fg-3 mt-0.5">Hint: {s.hint}</p></div>
                </div>
              ))}
            </div>
          </div>

          {/* Options or input */}
          {q.type==='mcq' && q.options ? (
            <div className="space-y-1.5">
              {q.options.map((opt,i)=>(
                <label key={i} className={`flex items-center gap-2.5 px-4 py-3 rounded-md border cursor-pointer text-sm transition-colors duration-150 ${answer===String(i)?'bg-accent-soft text-fg border-accent':'bg-surface text-fg-2 border-line hover:bg-hover hover:text-fg'}`}>
                  <input type="radio" name="practice-mcq" value={i} checked={answer===String(i)} onChange={e=>setAnswer(e.target.value)} className="accent-accent"/> {String.fromCharCode(65+i)}. {opt}
                </label>
              ))}
            </div>
          ) : (
            <textarea value={answer} onChange={e=>setAnswer(e.target.value)} placeholder={q.type==='code' ? 'Write code / answer here…' : 'Type your answer…'} rows={q.type==='code'?6:3} className={`input w-full text-sm ${q.type==='code' ? 'font-mono' : ''}`}/>
          )}

          {/* Marking rubric */}
          <div className="bg-raised rounded-md border border-line p-4">
            <p className="text-xs font-medium text-fg-2 mb-2">Marking rubric — {q.markingRubric?.reduce((s,r)=>s+r.marks,0)||10} marks</p>
            <ul className="space-y-1 text-xs text-fg-2">
              {q.markingRubric?.map((r,i)=><li key={i} className="flex justify-between gap-4"><span>{r.criterion}</span><span className="font-medium text-fg tabular-nums">{r.marks} marks — {r.whatToCheck}</span></li>)}
            </ul>
          </div>

          {/* Hints */}
          <div className="flex flex-wrap gap-1.5 items-center">
            <span className="text-xs font-medium text-fg-3">Hints</span>
            {q.hints?.map((h,i)=>(
              <button key={i} onClick={()=>setHintsShown(s=>Math.max(s,i+1))} className={`px-2.5 py-1 rounded-sm text-xs border transition-colors ${hintsShown>i? 'bg-warn-soft text-warn border-warn/25':'bg-surface text-fg-2 border-line hover:bg-hover hover:text-fg'}`}>{hintsShown>i? h : `Reveal hint ${i+1}`}</button>
            ))}
          </div>

          <div className="flex gap-2">
            <button onClick={submit} disabled={!answer || verifyLoading} className="btn btn-primary btn-lg flex-1">{verifyLoading?'Checking…':'Submit & check (step-marks)'}</button>
            <button onClick={generate} className="btn btn-secondary btn-lg">Next question <ArrowRight className="size-4" strokeWidth={1.75} /></button>
          </div>

          {verify && (
            <div className={`rounded-md border p-4 ${verify.percentage>=70?'bg-success-soft border-success/20':'bg-warn-soft border-warn/20'}`}>
              <div className="flex items-center justify-between mb-2">
                <p className="text-sm font-semibold text-fg tabular-nums">Score {verify.totalAwarded}/{verify.totalMax} ({verify.percentage}%) {verify.isCorrect?'✓':'↻'}</p>
                <span className="chip">{verify.weakConcept}</span>
              </div>
              <div className="space-y-1 mb-3">
                {verify.criterionResults?.map((c:any,i:number)=>(
                  <div key={i} className="flex justify-between gap-4 text-xs"><span className="text-fg-2">{c.criterion}</span><span className={c.awarded===c.max?'text-success':'text-warn'}>{c.awarded}/{c.max} — {c.feedback}</span></div>
                ))}
              </div>
              <p className="text-xs text-fg-2 mb-1">{verify.overallFeedback}</p>
              <div className="p-3 rounded-sm bg-surface border border-line">
                <p className="text-xs font-medium text-fg mb-1">Suggestive teaching</p>
                <p className="text-xs text-fg-2">{verify.suggestiveTeaching}</p>
                <p className="text-xs text-fg-3 mt-1">Next: {verify.nextStep}</p>
              </div>
              <details className="mt-2">
                <summary className="text-xs text-fg-2 cursor-pointer hover:text-fg">Worked solution</summary>
                <p className="text-xs text-fg-2 mt-1 whitespace-pre-wrap">{q.workedSolution}</p>
                <p className="text-xs text-warn mt-2">Common mistakes: {q.commonMistakes?.join(' • ')}</p>
                <p className="text-xs text-success mt-1">Next suggestion: {q.nextSuggestion}</p>
              </details>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PrereqTab({ sourceId }: { sourceId: string }) {
  const [qs, setQs] = useState<Array<{id:string; question:string; options:string[]; correctIndex:number; explanation:string; concept:string; difficulty:string}>>([]);
  const [topic, setTopic] = useState('');
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState<any>(null);
  const [error, setError] = useState<string|null>(null);
  const [phase, setPhase] = useState<'idle'|'quiz'|'analyzing'|'result'>('idle');

  const generate = async () => {
    setLoading(true); setError(null); setAnalysis(null);
    try {
      const r = await fetch('/api/practice/prereq', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ sourceId }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error||'Failed');
      setQs(d.questions||[]); setTopic(d.prereqTopic||''); setAnswers({}); setPhase('quiz');
    } catch(e){ setError(e instanceof Error? e.message:'Failed'); } finally{ setLoading(false); }
  };

  const submit = async () => {
    setPhase('analyzing'); setError(null);
    try {
      const ansArr = qs.map(q=> answers[q.id] ?? -1);
      const r = await fetch('/api/practice/prereq', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ sourceId, mode:'submit', answers: ansArr, questions: qs }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error||'Failed');
      setAnalysis(d.analysis); setPhase('result');
    } catch(e){ setError(e instanceof Error? e.message:'Failed'); setPhase('quiz'); }
  };

  const answered = Object.keys(answers).length;
  const pct = qs.length? Math.round((Object.values(answers).filter((v,i)=> v===qs[i]?.correctIndex).length/qs.length)*100):0;

  if (phase==='idle') return (
    <div className="bg-surface rounded-lg border border-line p-8 text-center">
      <div className="empty-state-icon mx-auto mb-4"><Compass className="size-4" strokeWidth={1.75} /></div>
      <h3 className="text-base font-semibold tracking-tight text-fg mb-1">Prerequisite check — quiz only</h3>
      <p className="text-sm text-fg-2 leading-relaxed mb-5 max-w-lg mx-auto">Assesses your <b className="font-medium text-fg">current understanding of prerequisites</b> before you start. Quiz-only (6 questions). Based on results we suggest what topics to focus on next.</p>
      <button onClick={generate} disabled={loading} className="btn btn-primary btn-lg">{loading?'Generating…':'Start prereq quiz'}</button>
      {error && <div className="text-xs text-danger mt-3">{error}</div>}
    </div>
  );

  if (phase==='analyzing') return (
    <div className="flex flex-col items-center justify-center py-16 gap-3"><span className="spinner"/><p className="text-sm text-fg-3">Analyzing gaps…</p></div>
  );

  if (phase==='result' && analysis) return (
    <div className="space-y-4">
      <div className="bg-surface rounded-lg border border-line p-5">
        <p className="text-sm font-semibold text-fg mb-1 tabular-nums">Diagnostic: {analysis.level} · Score {analysis.score ?? pct}%</p>
        <p className="text-xs text-fg-2">{analysis.overall}</p>
        <p className="text-xs font-medium text-warn mt-2">Focus next: {analysis.nextFocus}</p>
      </div>
      <div className="bg-surface rounded-lg border border-line p-5">
        <p className="text-sm font-semibold text-fg mb-3">Weak topics to focus</p>
        <div className="space-y-2">
          {(analysis.weakTopics||[]).map((w:any,i:number)=>(
            <div key={i} className="p-3 rounded-md bg-raised border border-line">
              <p className="text-sm font-medium text-fg">{w.concept}</p>
              <p className="text-xs text-fg-2">{w.why}</p>
              <p className="text-xs text-success mt-1">→ {w.action}</p>
            </div>
          ))}
          {(analysis.weakTopics||[]).length===0 && <p className="text-xs text-success">No weak topics — you are ready.</p>}
        </div>
        {(analysis.strongTopics||[]).length>0 && <p className="text-xs text-fg-2 mt-4">Strong: {(analysis.strongTopics||[]).join(', ')}</p>}
        {(analysis.studyPlan||[]).length>0 && <div className="mt-4 pt-4 border-t border-line"><p className="text-xs font-medium text-fg mb-1.5">Study plan</p><ol className="list-decimal pl-4 text-xs text-fg-2 space-y-0.5">{analysis.studyPlan.map((s:string,i:number)=><li key={i}>{s}</li>)}</ol></div>}
        <button onClick={()=>{setPhase('idle'); setAnalysis(null);}} className="btn btn-secondary mt-4">Retake</button>
      </div>
    </div>
  );

  // quiz phase
  return (
    <div className="space-y-3">
      <div className="bg-surface rounded-lg border border-line px-4 py-3 flex items-center gap-3">
        <span className="text-sm font-medium text-fg tabular-nums">{topic || 'Prerequisites'} · {answered}/{qs.length}</span>
        <span className="text-xs text-fg-3">Quiz only · diagnostic</span>
        <span className="ml-auto text-xs text-fg-2 tabular-nums">{pct}% so far</span>
      </div>
      {error && <div className="text-xs text-danger bg-danger-soft border border-danger/25 rounded-sm px-3 py-2">{error}</div>}
      <div className="space-y-3">
        {qs.map((q,i)=>(
          <div key={q.id} className="bg-surface rounded-lg border border-line p-5">
            <p className="text-xs text-fg-3 mb-1.5 tabular-nums">{i+1}. {q.concept} · {q.difficulty}</p>
            <p className="text-sm font-medium text-fg mb-3">{q.question}</p>
            <div className="space-y-1.5">
              {q.options.map((opt,j)=>(
                <label key={j} className={`flex items-center gap-2.5 px-4 py-3 rounded-md border cursor-pointer text-sm transition-colors duration-150 ${answers[q.id]===j? 'bg-accent-soft text-fg border-accent':'bg-surface text-fg-2 border-line hover:bg-hover hover:text-fg'}`}>
                  <input type="radio" className="accent-accent" name={`pre-${q.id}`} checked={answers[q.id]===j} onChange={()=>setAnswers(a=>({...a, [q.id]: j}))}/> {String.fromCharCode(65+j)}. {opt}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <button onClick={submit} disabled={Object.keys(answers).length < qs.length} className="btn btn-primary btn-lg flex-1">Submit prereq quiz → get focus plan</button>
        <button onClick={()=>setPhase('idle')} className="btn btn-secondary btn-lg">Cancel</button>
      </div>
      <p className="text-xs text-center text-fg-3">This is quiz-only; we suggest what topics to focus on next based on your gaps.</p>
    </div>
  );
}
