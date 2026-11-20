// Quick Build on web: the same fixed path of slots as the mobile builder, with
// the design drawn on the canvas beside it, where the preview also plays.
import {
  ComponentKind,
  MAX_APP_REPLICAS,
  MAX_DB_REPLICAS,
  buildDesign,
  chaosLabel,
  defaultSlots,
  designCost,
  fromDesign,
  place,
  priceOf,
  type Match,
  type SimResult,
  type Slots,
} from '@arena/core';
import { buildReplay } from '@arena/replay';
import { Link, useNavigate } from '@tanstack/react-router';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { DesignCanvas } from '@/canvas/design-canvas';
import { MatchPanel } from '@/canvas/panels';
import { MatchClock, OpponentChip } from '@/components/opponent';
import { PreviewFooter } from '@/components/preview-playback';
import { Button, Meter, Num, Stepper, Toggle } from '@/components/ui';
import { matches, previews } from '@/lib/api';
import { bestScore, recallSlots, rememberSlots } from '@/lib/session';
import { useAutoSubmit, useCountdown } from '@/lib/use-countdown';
import { usePlayback } from '@/lib/use-playback';

function Slot({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-3">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-xs text-text-muted">{hint}</p>
      </div>
      {children}
    </section>
  );
}

/** One choice out of a few, such as no CDN or a CDN. */
function Choice<T extends string | boolean>({ label, value, options, onChange, disabled }: {
  label: string;
  value: T;
  options: { value: T; label: string; price?: number }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition-colors duration-fast focus-visible:shadow-glow focus-visible:outline-none disabled:opacity-40 ${
              on ? 'border-accent bg-surface-2 text-text' : 'border-border bg-surface text-text-muted hover:text-text'
            }`}>
            {on && <span className="text-accent">✓</span>}
            {o.label}
            {o.price ? <Num className="text-xs text-text-muted">{o.price}</Num> : null}
          </button>
        );
      })}
    </div>
  );
}

export function QuickBuildPage({ id }: { id: string }) {
  const navigate = useNavigate();
  const retry = recallSlots(id);
  const toBeat = bestScore(id);
  const [match, setMatch] = useState<Match>();
  const [slots, setSlots] = useState<Slots>(retry ?? defaultSlots);
  const [preview, setPreview] = useState<SimResult>();
  const [busy, setBusy] = useState<'preview' | 'submit'>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let live = true;
    matches
      .getMatch({ id })
      .then((r) => live && setMatch(r.match))
      .catch((e) => live && setError(String(e)));
    return () => {
      live = false;
    };
  }, [id]);

  const design = useMemo(() => buildDesign(slots), [slots]);
  const graph = useMemo(() => place(fromDesign(design)), [design]);
  const sc = match?.scenario;
  const prices = match?.prices;
  const budget = sc?.budget ?? 0;
  const cost = designCost(design, prices);
  const over = budget > 0 && cost > budget;
  const price = (k: ComponentKind) => priceOf(prices, k);

  const replay = useMemo(() => (preview ? buildReplay(preview, design) : undefined), [preview, design]);
  const pb = usePlayback(replay);
  const locked = !!replay; // the design is shown as it ran while the preview plays

  const set = (patch: Partial<Slots>) => {
    setSlots((s) => ({ ...s, ...patch }));
    setPreview(undefined); // a preview describes the design it ran
    pb.stop();
  };

  async function runPreview() {
    if (!sc || !match) return;
    setBusy('preview');
    setError(undefined);
    try {
      const r = await previews.preview({ seed: match.seed, scenario: sc, design });
      setPreview(r.result);
      pb.start(r.result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  }

  async function submit() {
    setBusy('submit');
    setError(undefined);
    try {
      const r = await matches.submitDesign({ matchId: id, design });
      if (!r.submission) throw new Error('The server returned no submission.');
      rememberSlots(id, slots);
      await navigate({ to: '/result/$id', params: { id: r.submission.id } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(undefined);
    }
  }

  // At zero the current slots are submitted, unless this is a practice retry.
  const left = useCountdown(match?.deadline);
  useAutoSubmit(left, !busy && !over && retry === undefined, () => void submit());

  const dbKind = slots.db === 'sql' ? ComponentKind.SQL_DB : ComponentKind.NOSQL_DB;

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-2">
        <Link to="/" className="text-sm text-text-muted hover:text-text">
          ← Arena
        </Link>
        <h1 className="text-base font-semibold">
          Quick Build{match?.scenarioInfo?.title && <span className="font-normal text-text-muted"> · {match.scenarioInfo.title}</span>}
        </h1>
        {match && <OpponentChip opponent={match.opponent} matchId={id} />}
        <MatchClock left={left} />
        <div className="flex w-48 flex-col gap-1">
          <div className="flex items-baseline justify-between text-xs text-text-muted">
            <span>Budget</span>
            <Num className="text-sm text-text">
              <span className={over ? 'text-fail' : ''}>{cost}</span> / {budget || '–'}
            </Num>
          </div>
          <Meter value={cost} max={budget || 1} tone={over ? 'fail' : budget - cost <= 3 ? 'warn' : 'accent'} label={`Budget used ${cost} of ${budget}`} />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {sc?.chaos.map((c) => (
            <span key={c} className={`rounded-full border px-2.5 py-0.5 text-xs font-medium text-warn ${pb.active.some((e) => e.kind === c) ? 'border-warn bg-surface-2' : 'border-border'}`}>
              ⚡ {chaosLabel[c] ?? 'Chaos'}
            </span>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="secondary" onClick={runPreview} disabled={!sc || !!busy || over}>
            {busy === 'preview' ? 'Running…' : 'Preview'}
          </Button>
          <Button onClick={submit} disabled={!sc || !!busy || over}>
            {busy === 'submit' ? 'Submitting…' : 'Submit for ranking'}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <aside aria-label="Your design" className="flex shrink-0 flex-col gap-3 overflow-y-auto border-border bg-bg p-3 lg:w-80 lg:border-r">
          {over && (
            <p aria-live="polite" className="text-sm font-medium text-fail">
              ✕ {cost - budget} over budget. Remove something to play.
            </p>
          )}
          {toBeat !== undefined && (
            <div className="flex items-baseline justify-between rounded-xl border border-accent bg-surface p-3 text-sm">
              <span className="text-text-muted">Score to beat</span>
              <Num className="text-xl">{toBeat}</Num>
            </div>
          )}
          <Slot title="Edge" hint="Answers repeat reads at the edge. Writes still pass through.">
            <Choice
              label="Edge"
              value={slots.cdn}
              disabled={locked}
              onChange={(cdn) => set({ cdn })}
              options={[
                { value: false, label: 'None' },
                { value: true, label: 'CDN', price: price(ComponentKind.CDN) },
              ]}
            />
          </Slot>
          <Slot title="Balancer" hint="Without one, extra app servers share traffic unevenly.">
            <Choice
              label="Balancer"
              value={slots.lb}
              disabled={locked}
              onChange={(lb) => set({ lb })}
              options={[
                { value: false, label: 'None' },
                { value: true, label: 'Load balancer', price: price(ComponentKind.LOAD_BALANCER) },
              ]}
            />
          </Slot>
          <Slot title="App servers" hint={`Each server costs ${price(ComponentKind.APP_SERVER)}.`}>
            <Stepper label="app servers" value={slots.appReplicas} min={1} max={MAX_APP_REPLICAS} disabled={locked} onChange={(n) => set({ appReplicas: n })} />
          </Slot>
          <Slot title="Cache" hint="Answers repeat reads before they reach the database.">
            <Choice
              label="Cache"
              value={slots.cache}
              disabled={locked}
              onChange={(cache) => set({ cache })}
              options={[
                { value: false, label: 'None' },
                { value: true, label: 'Cache', price: price(ComponentKind.CACHE) },
              ]}
            />
          </Slot>
          <Slot title="Database" hint="SQL is cheap but has one primary. NoSQL is faster and spreads across replicas.">
            <Choice
              label="Database"
              value={slots.db}
              disabled={locked}
              onChange={(db) => set({ db })}
              options={[
                { value: 'sql', label: 'SQL', price: price(ComponentKind.SQL_DB) },
                { value: 'nosql', label: 'NoSQL', price: price(ComponentKind.NOSQL_DB) },
              ]}
            />
            <p className="text-xs text-text-muted">Replicas cost {price(dbKind)} each.</p>
            <Stepper label="database replicas" value={slots.dbReplicas} min={1} max={MAX_DB_REPLICAS} disabled={locked} onChange={(n) => set({ dbReplicas: n })} />
          </Slot>
          <Slot title="Resilience" hint="How the system behaves when parts fail. Failover needs a database replica to help there.">
            <div className="flex flex-wrap gap-2">
              <Toggle label="Failover" price={prices?.failover} on={slots.failover} disabled={locked} onChange={() => set({ failover: !slots.failover })} />
              <Toggle label="Retry with backoff" price={prices?.retryBackoff} on={slots.retryBackoff} disabled={locked} onChange={() => set({ retryBackoff: !slots.retryBackoff })} />
              <Toggle label="Circuit breaker" price={prices?.circuitBreaker} on={slots.circuitBreaker} disabled={locked} onChange={() => set({ circuitBreaker: !slots.circuitBreaker })} />
            </div>
          </Slot>
          {locked && <p className="text-xs text-text-muted">Press “Edit design” below to change it.</p>}
        </aside>

        <main className="relative min-h-[360px] min-w-0 flex-1">
          <ReactFlowProvider>
            <DesignCanvas graph={graph} prices={prices} frame={pb.frame} peak={pb.peak} chaosIds={pb.chaosIds} failureId={pb.failureId} />
          </ReactFlowProvider>
          <div className="pointer-events-none absolute left-3 top-3 flex max-w-md flex-col items-start gap-2">
            {error && (
              <p aria-live="polite" className="rounded-lg border border-fail bg-surface-2 px-3 py-2 text-sm font-medium text-fail">
                ✕ {error}
              </p>
            )}
            {replay && pb.active.length > 0 && (
              <p aria-live="polite" className="rounded-lg border border-warn bg-surface-2 px-3 py-2 text-sm font-semibold text-warn">
                ⚡ {pb.active.map((e) => chaosLabel[e.kind] ?? 'Chaos').join(' · ')}
              </p>
            )}
          </div>
        </main>

        <aside aria-label="Details" className="shrink-0 overflow-y-auto border-border bg-surface lg:w-80 lg:border-l">
          <MatchPanel
            scenario={sc}
            info={match?.scenarioInfo}
            howTo={
              <div className="rounded-lg border border-border p-3 text-sm text-text-muted">
                <p className="mb-1 font-semibold text-text">How to build</p>
                <p>Pick each slot on the left. Requests flow in that order, from the clients to the database. Preview runs this match&apos;s traffic and chaos, unranked.</p>
              </div>
            }
          />
        </aside>
      </div>

      {replay && (
        <PreviewFooter
          replay={replay}
          pb={pb}
          onEdit={() => {
            setPreview(undefined);
            pb.stop();
          }}
        />
      )}
    </div>
  );
}
