// Gemini's coach and Chaos Master on the result page. Every number shown here
// comes from the simulator; Gemini only chooses and explains.
import { chaosLabel, nodeName, type ChaosKind, type CoachFix, type Design, type RedTeamResponse } from '@arena/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { Button, Num } from '@/components/ui';
import { coach, errorText, redTeam } from '@/lib/api';

export function CoachPanel({ submissionId, onWatch }: { submissionId: string; onWatch: (fix: CoachFix) => Promise<void> }) {
  const q = useQuery({
    queryKey: ['coach', submissionId],
    queryFn: async () => (await coach.getCoaching({ submissionId })).coaching,
    staleTime: Infinity,
    retry: false,
  });
  const [watching, setWatching] = useState<string>();
  const [watchError, setWatchError] = useState<string>();
  const c = q.data;
  return (
    <section aria-label="Coach" className="flex flex-col gap-2 rounded-2xl border border-accent bg-surface p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-accent">✦ Gemini coach</h2>
        {c && !c.byGemini && <span className="text-xs text-text-muted">from the simulator alone</span>}
      </div>
      {q.isPending && <p className="text-sm text-text-muted motion-safe:animate-pulse">Gemini is reading your run…</p>}
      {q.error && <p className="text-sm text-fail">✕ {errorText(q.error)}</p>}
      {c && (
        <>
          <p className="text-sm">{c.summary}</p>
          {c.whyFailed && <p className="text-sm text-text-muted">{c.whyFailed}</p>}
          {c.fixes.length === 0 && <p className="text-sm text-text-muted">No single change within your budget scores higher. Nice work.</p>}
          <ol className="flex flex-col gap-2">
            {c.fixes.map((f) => (
              <li key={f.moveId} className="rounded-xl bg-surface-2 p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold">{f.title}</span>
                  <Num className="text-sm text-ok">+{f.scoreAfter - f.scoreBefore}</Num>
                </div>
                {f.why && <p className="text-sm text-text-muted">{f.why}</p>}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-text-muted">
                    ✓ Verified by the simulator: <Num>{f.scoreBefore}</Num> → <Num className="text-text">{f.scoreAfter}</Num>, cost <Num>{f.costAfter}</Num>
                  </span>
                  <Button
                    variant="secondary"
                    disabled={watching !== undefined}
                    onClick={async () => {
                      setWatching(f.moveId);
                      setWatchError(undefined);
                      try {
                        await onWatch(f);
                      } catch (e) {
                        setWatchError(errorText(e));
                      } finally {
                        setWatching(undefined);
                      }
                    }}>
                    {watching === f.moveId ? 'Running…' : 'Watch it'}
                  </Button>
                </div>
              </li>
            ))}
          </ol>
          {watchError && <p className="text-sm text-fail">✕ {watchError}</p>}
          {c.realWorld && (
            <div className="rounded-xl border border-border p-3 text-sm">
              <div className="text-xs font-semibold text-text-muted">In the real world · found with Google Search</div>
              <p>{c.realWorld}</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {c.sources.map((s) => (
                  <li key={s.url}>
                    <a href={s.url} target="_blank" rel="noreferrer" className="text-xs text-accent underline">
                      {s.title || s.url}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

export function RedTeamPanel({ submissionId, design, onAttack }: { submissionId: string; design: Design; onAttack: (r: RedTeamResponse) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [out, setOut] = useState<RedTeamResponse>();
  const label = (k: ChaosKind) => chaosLabel[k] ?? 'Chaos';
  const part = (id: string) => (design.nodes.some((n) => n.id === id) ? nodeName(id).toLowerCase() : id);

  async function run() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await redTeam.redTeam({ submissionId });
      setOut(r);
      onAttack(r);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Chaos Master" className="flex flex-col gap-2 rounded-2xl border border-warn bg-surface p-4">
      <h2 className="text-sm font-semibold text-warn">⚡ Chaos Master</h2>
      {!out && (
        <>
          <p className="text-sm text-text-muted">Gemini attacks your design with up to five extra chaos events and keeps the one that hurts most. Unrated.</p>
          <Button onClick={run} disabled={busy}>
            {busy ? 'Gemini is attacking…' : 'Red-team my design'}
          </Button>
        </>
      )}
      {error && <p className="text-sm text-fail">✕ {error}</p>}
      {out?.winner && (
        <>
          <p className="text-sm">
            <span className="font-semibold">{label(out.winner.kind)}</span>: <Num>{out.baselineScore}</Num> →{' '}
            <Num className={out.winner.broke ? 'text-fail' : 'text-text'}>{out.winner.score}</Num>
            {out.winner.broke && <span className="text-fail"> ✕ broke your {part(out.winner.failedNodeId)}</span>}
          </p>
          <p className="text-sm text-text-muted">{out.explanation}</p>
          <ul className="flex flex-wrap gap-1.5" aria-label="Attacks tried">
            {out.attempts.map((a) => (
              <li key={a.kind} className={`rounded-full border px-2 py-0.5 text-xs ${a === out.winner || a.kind === out.winner?.kind ? 'border-warn text-warn' : 'border-border text-text-muted'}`}>
                {label(a.kind)} <Num>{a.score}</Num>
              </li>
            ))}
          </ul>
          <Button variant="secondary" onClick={() => onAttack(out)}>
            Replay the attack
          </Button>
        </>
      )}
    </section>
  );
}
