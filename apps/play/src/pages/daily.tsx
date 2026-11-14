// Daily Outage: study the outage against a two-minute clock, say where it
// started and why, then make one change that would have held, and share.
import {
  ChaosKind,
  ComponentKind,
  chaosBlurb,
  chaosLabel,
  clock,
  logText,
  logTime,
  moveText,
  partName,
  shareText,
  streakText,
  tierLabel,
  type DailyPlay,
  type DailyPuzzle,
  type Streak,
} from '@arena/core';
import { buildReplay } from '@arena/replay';
import { Link } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { MatchClock } from '@/components/opponent';
import { ReplayStrip } from '@/components/replay-strip';
import { Button, Num } from '@/components/ui';
import { daily } from '@/lib/api';
import { useCountdown } from '@/lib/use-countdown';

const TONE = { fail: 'text-fail', warn: 'text-warn', ok: 'text-ok', info: 'text-text-muted' } as const;
const TONE_SYMBOL = { fail: '✕', warn: '▲', ok: '●', info: '›' } as const;

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 ${className}`}>{children}</section>;
}

/** A selectable option; selection shows a check mark as well as the accent border. */
function Option({ label, selected, onClick, aside }: { label: string; selected: boolean; onClick: () => void; aside?: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-left text-sm font-medium transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none ${
        selected ? 'border-accent bg-surface-2 text-text' : 'border-border bg-surface text-text-muted hover:text-text'
      }`}>
      {selected && <span className="text-accent">✓</span>}
      {label}
      {aside}
    </button>
  );
}

function Mark({ ok, label, detail }: { ok?: boolean; label: string; detail: string }) {
  return (
    <div className="rounded-xl bg-surface-2 p-3">
      <div className={`text-sm font-semibold ${ok ? 'text-ok' : 'text-fail'}`}>
        {ok ? '✓' : '✕'} {label}
      </div>
      <p className="text-sm text-text-muted">{detail}</p>
    </div>
  );
}

export function DailyPage() {
  const [puzzle, setPuzzle] = useState<DailyPuzzle>();
  const [play, setPlay] = useState<DailyPlay>();
  const [streak, setStreak] = useState<Streak>();
  const [error, setError] = useState<string>();
  const [part, setPart] = useState<string>();
  const [cause, setCause] = useState<ChaosKind>();
  const [move, setMove] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    daily
      .getDaily({})
      .then((r) => {
        if (!live) return;
        setPuzzle(r.puzzle);
        setPlay(r.play);
        setStreak(r.streak);
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, []);

  const answered = !!play?.diagnosis;
  const left = useCountdown(answered ? undefined : play?.deadline);

  async function diagnose() {
    if (!play || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await daily.diagnose({ date: play.date, partId: part ?? '', cause: cause ?? ChaosKind.UNSPECIFIED });
      setPlay(r.play);
      setStreak(r.streak);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  // At zero, send whatever is picked, once, and only if this page watched the
  // clock run down; an empty pick counts as wrong.
  const sawTime = useRef(false);
  const autoSent = useRef(false);
  const latest = useRef(diagnose);
  useEffect(() => {
    latest.current = diagnose;
    if (left !== undefined && left > 0) sawTime.current = true;
  });
  useEffect(() => {
    if (left !== 0 || !sawTime.current || autoSent.current || answered) return;
    autoSent.current = true;
    void latest.current();
  }, [left, answered]);

  async function fix() {
    if (!play || !move || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const r = await daily.fix({ date: play.date, moveId: move });
      setPlay(r.play);
      setStreak(r.streak);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!puzzle) return;
    const text = shareText(puzzle.number, play, streak);
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      }
    } catch {
      // The player closed the share sheet.
    }
  }

  const evidence = useMemo(() => (puzzle?.evidence ? buildReplay(puzzle.evidence, puzzle.design) : undefined), [puzzle]);
  const outage = useMemo(() => (play?.outage ? buildReplay(play.outage, puzzle?.design) : undefined), [play, puzzle]);
  const fixed = useMemo(() => (play?.fix?.result ? buildReplay(play.fix.result, play.fix.design) : undefined), [play]);

  if (!puzzle || !play) {
    return (
      <main className="mx-auto flex min-h-full max-w-xl flex-col justify-center p-6">
        {error ? <p className="text-sm text-fail">✕ Could not load today&apos;s outage: {error}</p> : <p className="text-sm text-text-muted">Paging you in…</p>}
      </main>
    );
  }

  const d = play.diagnosis;
  const name = (id: string) => partName(puzzle.design, id);
  const moveName = (id: string) => {
    const m = puzzle.moves.find((x) => x.id === id);
    return m ? moveText(m, puzzle.design) : id;
  };
  const parts = puzzle.design?.nodes.filter((n) => n.kind !== ComponentKind.CLIENT) ?? [];

  // The replay beside the questions: the evidence while studying, the real
  // outage once answered, the fixed design once tried.
  const shown = play.fix && fixed && play.fix.design ? { replay: fixed, design: play.fix.design, key: 'fix' } : outage && d ? { replay: outage, design: puzzle.design!, key: 'outage' } : evidence ? { replay: evidence, design: puzzle.design!, key: 'evidence' } : undefined;

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 p-4">
      <header className="flex flex-wrap items-center gap-3">
        <Link to="/" className="text-sm text-text-muted hover:text-text">
          ← Arena
        </Link>
        <h1 className="text-lg font-semibold">
          Daily Outage <Num>#{puzzle.number}</Num>
        </h1>
        <span className="text-xs text-text-muted">{tierLabel[puzzle.tier]}</span>
        <span className="ml-auto">{answered ? <span className="text-sm font-medium text-accent">🔥 {streakText(streak)}</span> : <MatchClock left={left} />}</span>
      </header>

      <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
        <div className="flex flex-col gap-4">
          <Card className="border-fail">
            <div className="text-xs font-medium uppercase tracking-wide text-fail">✕ Incident · triggered</div>
            <h2 className="text-lg font-semibold">{puzzle.title}</h2>
            <p className="text-sm text-text-muted">{puzzle.brief}</p>
          </Card>

          {!d && (
            <Card>
              <h3 className="font-semibold">1. Where did it start?</h3>
              <div className="flex flex-wrap gap-2">
                {parts.map((n) => (
                  <Option key={n.id} label={name(n.id)} selected={part === n.id} onClick={() => setPart(n.id)} />
                ))}
              </div>
              <h3 className="font-semibold">2. What caused it?</h3>
              <div className="flex flex-col gap-2">
                {puzzle.causes.map((c) => (
                  <Option key={c} label={chaosLabel[c] ?? 'Unknown'} selected={cause === c} onClick={() => setCause(c)} />
                ))}
              </div>
              {cause !== undefined && <p className="text-sm text-text-muted">{chaosBlurb[cause]}</p>}
              <Button className="h-11" onClick={diagnose} disabled={busy || part === undefined || cause === undefined}>
                {busy ? 'Checking…' : 'Submit diagnosis'}
              </Button>
            </Card>
          )}

          {d && (
            <Card>
              <div className="flex items-baseline justify-between">
                <h3 className="text-lg font-semibold">{d.partCorrect && d.causeCorrect ? '✓ Diagnosed' : d.timedOut ? '⏱ Out of time' : 'Diagnosis'}</h3>
                {!d.timedOut && <Num className="text-sm text-text-muted">{clock(d.elapsedMs)}</Num>}
              </div>
              <Mark
                ok={d.partCorrect}
                label="Where"
                detail={`It started at ${name(d.answerPartId)}${!d.partCorrect && d.partId ? `, not ${name(d.partId)}` : ''}.`}
              />
              <Mark
                ok={d.causeCorrect}
                label="Why"
                detail={`${chaosLabel[d.answerCause] ?? 'Unknown'}${!d.causeCorrect && d.cause ? `, not ${chaosLabel[d.cause] ?? 'that'}` : ''}.`}
              />
              <p className="text-sm">{play.explain}</p>
            </Card>
          )}

          {d && !play.fix && (
            <Card>
              <h3 className="font-semibold">3. Make one change that would have held</h3>
              <p className="text-sm text-text-muted">
                One try, on the same seed. Budget <Num className="text-text">{puzzle.scenario?.budget ?? 0}</Num>, spent{' '}
                <Num className="text-text">{puzzle.evidence?.summary?.cost ?? 0}</Num>.
              </p>
              <div className="flex flex-col gap-2">
                {puzzle.moves.map((m) =>
                  m.affordable ? (
                    <Option key={m.id} label={moveText(m, puzzle.design)} selected={move === m.id} onClick={() => setMove(m.id)} aside={<Num className="ml-auto text-xs text-text-muted">+{m.cost}</Num>} />
                  ) : (
                    <div key={m.id} className="flex items-center px-3 text-sm text-text-muted opacity-60">
                      {moveText(m, puzzle.design)}
                      <span className="ml-auto text-xs">
                        <Num>+{m.cost}</Num> over budget
                      </span>
                    </div>
                  ),
                )}
              </div>
              <Button className="h-11" onClick={fix} disabled={busy || !move}>
                {busy ? 'Running…' : 'Run the fix'}
              </Button>
            </Card>
          )}

          {play.fix && (
            <Card className={play.fix.held ? 'border-ok' : 'border-fail'}>
              <div className={`text-lg font-semibold ${play.fix.held ? 'text-ok' : 'text-fail'}`}>{play.fix.held ? '✓ It held' : '✕ Still fell over'}</div>
              <p className="text-sm text-text-muted">You tried: {moveName(play.fix.moveId)}</p>
              <p className="text-sm text-text-muted">Would have held: {play.fix.fixingMoveIds.map(moveName).join('; ')}</p>
              <p className="text-sm">{play.fix.note}</p>
            </Card>
          )}

          {answered && (
            <div className="flex flex-col gap-2">
              <Button className="h-11" onClick={share}>
                {copied ? '✓ Copied to clipboard' : 'Share result'}
              </Button>
              <Link to="/">
                <Button variant="secondary" className="h-11 w-full">
                  Back to the arena
                </Button>
              </Link>
            </div>
          )}
          {error && (
            <p aria-live="polite" className="text-sm text-fail">
              ✕ {error}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-4">
          {shown && <ReplayStrip key={shown.key} replay={shown.replay} design={shown.design} className="min-h-[480px]" />}
          {!d && (
            <Card>
              <h3 className="font-semibold">Incident log</h3>
              {puzzle.log.length === 0 ? (
                <p className="text-sm text-text-muted">Monitoring recorded nothing unusual.</p>
              ) : (
                <ol className="flex max-h-72 flex-col gap-1 overflow-y-auto font-mono text-xs">
                  {puzzle.log.map((line, i) => {
                    const { text, tone } = logText(line, puzzle.design);
                    return (
                      <li key={i}>
                        <span className="inline-block w-16 text-text-muted">{logTime(line.tick)}</span>
                        <span className={TONE[tone]}>{TONE_SYMBOL[tone]}</span> {text}
                      </li>
                    );
                  })}
                </ol>
              )}
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
