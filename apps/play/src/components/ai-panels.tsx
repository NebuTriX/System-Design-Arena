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
    <section aria-label="Gemini coach" className="flex flex-col gap-3">
      {q.isPending && <p className="text-sm text-text-muted motion-safe:animate-pulse">✦ Gemini is reading your run…</p>}
      {q.error && <p className="text-sm text-fail">✕ {errorText(q.error)}</p>}
      {c && (
        <>
          <div className="flex flex-col gap-1">
            <p className="text-sm leading-relaxed">{c.summary}</p>
            {c.whyFailed && <p className="text-sm leading-relaxed text-text-muted">{c.whyFailed}</p>}
            {!c.byGemini && <p className="text-xs text-text-muted">Written from the simulator&apos;s results; Gemini was unavailable.</p>}
          </div>
          {c.fixes.length === 0 && <p className="text-sm text-text-muted">No single change within your budget scores higher. Nice work.</p>}
          {c.fixes.length > 0 && <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Fixes, verified on your seed</h3>}
          <ol className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {c.fixes.map((f) => (
              <li key={f.moveId} className="flex flex-col gap-1 p-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-semibold">{f.title}</span>
                  <span className="shrink-0 text-xs text-text-muted">
                    <Num>{f.scoreBefore}</Num> → <Num className="text-sm font-semibold text-ok">{f.scoreAfter}</Num>
                  </span>
                </div>
                {f.why && <p className="text-sm leading-relaxed text-text-muted">{f.why}</p>}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-text-muted">
                    ✓ Simulator-checked · cost <Num>{f.costAfter}</Num>
                  </span>
                  <button
                    type="button"
                    className="text-xs font-medium text-accent hover:underline focus-visible:shadow-glow focus-visible:outline-none disabled:opacity-40"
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
                    {watching === f.moveId ? 'Running…' : '▶ Watch it run'}
                  </button>
                </div>
              </li>
            ))}
          </ol>
          {watchError && <p className="text-sm text-fail">✕ {watchError}</p>}
          {c.realWorld && (
            <div className="flex flex-col gap-1 rounded-xl bg-surface-2 p-3 text-sm">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">In the real world · Google Search</h3>
              <p className="leading-relaxed">{c.realWorld}</p>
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
    <section aria-label="Chaos Master" className="flex flex-col gap-3">
      {!out && (
        <>
          <p className="text-sm leading-relaxed text-text-muted">
            Gemini attacks your design with up to five extra chaos events, run by the simulator on your seed, and keeps the one that hurts most. Unrated.
          </p>
          <Button onClick={run} disabled={busy}>
            {busy ? '⚡ Gemini is attacking… (about a minute)' : '⚡ Red-team my design'}
          </Button>
        </>
      )}
      {error && <p className="text-sm text-fail">✕ {error}</p>}
      {out?.winner && (
        <>
          <div className="flex flex-col gap-1 rounded-xl border border-warn p-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-warn">⚡ Hurt most: {label(out.winner.kind)}</span>
            <span className="text-sm">
              Score <Num>{out.baselineScore}</Num> → <Num className={`text-lg font-semibold ${out.winner.broke ? 'text-fail' : 'text-text'}`}>{out.winner.score}</Num>
              {out.winner.broke && <span className="text-fail"> · ✕ broke your {part(out.winner.failedNodeId)}</span>}
            </span>
          </div>
          <p className="text-sm leading-relaxed text-text-muted">{out.explanation}</p>
          <div className="flex flex-col gap-1">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Attacks tried</h3>
            <ul className="flex flex-wrap gap-1.5">
              {out.attempts.map((a) => (
                <li key={a.kind} className={`rounded-full border px-2 py-0.5 text-xs ${a.kind === out.winner?.kind ? 'border-warn text-warn' : 'border-border text-text-muted'}`}>
                  {label(a.kind)} <Num>{a.score}</Num>
                </li>
              ))}
            </ul>
          </div>
          <Button variant="secondary" onClick={() => onAttack(out)}>
            ▶ Replay the attack
          </Button>
        </>
      )}
    </section>
  );
}
