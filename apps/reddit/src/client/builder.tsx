// The Quick Build slots as the path a request takes, top to bottom, with what
// each part costs and a live budget meter.
import {
  ComponentKind,
  MAX_APP_REPLICAS,
  MAX_DB_REPLICAS,
  buildDesign,
  designCost,
  kindBlurb,
  kindLabel,
  priceOf,
  type Prices,
  type Slots,
} from '@arena/core';
import type { ReactNode } from 'react';
import { Meter, Num, PartIcon, Stepper, Toggle } from './ui';

function Row({ kind, title, blurb, price, children, off }: { kind: ComponentKind; title: string; blurb?: string; price?: number; children?: ReactNode; off?: boolean }) {
  return (
    <li className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${off ? 'border-dashed border-border bg-transparent' : 'border-border bg-surface'}`}>
      <PartIcon kind={kind} size={22} className={off ? 'text-text-muted' : 'text-flow'} />
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-medium ${off ? 'text-text-muted' : ''}`}>{title}</p>
        <p className="truncate text-xs text-text-muted">{blurb ?? kindBlurb[kind] ?? ''}</p>
      </div>
      {price !== undefined ? <Num className="text-xs text-text-muted">{price}</Num> : null}
      {children}
    </li>
  );
}

function Link() {
  return <li aria-hidden className="ml-[22px] h-2 w-px bg-border" />;
}

export function Builder({ slots, onChange, prices, budget, disabled }: { slots: Slots; onChange: (s: Slots) => void; prices: Prices | undefined; budget: number; disabled?: boolean }) {
  const set = (patch: Partial<Slots>) => onChange({ ...slots, ...patch });
  const cost = designCost(buildDesign(slots), prices);
  const over = budget > 0 && cost > budget;
  const p = (k: ComponentKind) => priceOf(prices, k);
  const dbKind = slots.db === 'sql' ? ComponentKind.SQL_DB : ComponentKind.NOSQL_DB;

  return (
    <section aria-label="Your design" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between text-sm">
          <span className="text-text-muted">Budget</span>
          <span className={over ? 'text-fail' : ''}>
            {over ? '✕ ' : ''}
            <Num>{cost}</Num> / <Num>{budget}</Num>
          </span>
        </div>
        <Meter value={cost} max={budget} tone={over ? 'fail' : cost / Math.max(budget, 1) > 0.85 ? 'warn' : 'accent'} label="Budget used" />
      </div>

      <ol className="flex flex-col">
        <Row kind={ComponentKind.CLIENT} title="Users" blurb="Every request starts here and flows down." />
        <Link />
        <Row kind={ComponentKind.CDN} title={kindLabel[ComponentKind.CDN] ?? 'CDN'} off={!slots.cdn}>
          <Toggle label={slots.cdn ? 'On' : 'Add'} price={p(ComponentKind.CDN)} on={slots.cdn} onChange={() => set({ cdn: !slots.cdn })} disabled={disabled} />
        </Row>
        <Link />
        <Row kind={ComponentKind.LOAD_BALANCER} title={kindLabel[ComponentKind.LOAD_BALANCER] ?? 'Load balancer'} off={!slots.lb}>
          <Toggle label={slots.lb ? 'On' : 'Add'} price={p(ComponentKind.LOAD_BALANCER)} on={slots.lb} onChange={() => set({ lb: !slots.lb })} disabled={disabled} />
        </Row>
        <Link />
        <Row kind={ComponentKind.APP_SERVER} title={kindLabel[ComponentKind.APP_SERVER] ?? 'App servers'} price={p(ComponentKind.APP_SERVER)}>
          <Stepper label="app servers" value={slots.appReplicas} min={1} max={MAX_APP_REPLICAS} onChange={(n) => set({ appReplicas: n })} disabled={disabled} />
        </Row>
        <Link />
        <Row kind={ComponentKind.CACHE} title={kindLabel[ComponentKind.CACHE] ?? 'Cache'} off={!slots.cache}>
          <Toggle label={slots.cache ? 'On' : 'Add'} price={p(ComponentKind.CACHE)} on={slots.cache} onChange={() => set({ cache: !slots.cache })} disabled={disabled} />
        </Row>
        <Link />
        <Row kind={dbKind} title="Database" price={p(dbKind)}>
          <div className="flex flex-col items-end gap-1.5">
            <div role="radiogroup" aria-label="Database type" className="flex rounded-lg border border-border p-0.5 text-xs">
              {(['sql', 'nosql'] as const).map((db) => (
                <button
                  key={db}
                  type="button"
                  role="radio"
                  aria-checked={slots.db === db}
                  disabled={disabled}
                  onClick={() => set({ db })}
                  className={`rounded-md px-2.5 py-1 font-medium ${slots.db === db ? 'bg-surface-2 text-text' : 'text-text-muted'}`}>
                  {db === 'sql' ? 'SQL' : 'NoSQL'}
                </button>
              ))}
            </div>
            <Stepper label="database replicas" value={slots.dbReplicas} min={1} max={MAX_DB_REPLICAS} onChange={(n) => set({ dbReplicas: n })} disabled={disabled} />
          </div>
        </Row>
      </ol>

      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-semibold uppercase tracking-widest text-text-muted">Resilience</p>
        <div className="flex flex-wrap gap-2">
          <Toggle label="Failover" price={prices?.failover} on={slots.failover} onChange={() => set({ failover: !slots.failover })} disabled={disabled} />
          <Toggle label="Retry + backoff" price={prices?.retryBackoff} on={slots.retryBackoff} onChange={() => set({ retryBackoff: !slots.retryBackoff })} disabled={disabled} />
          <Toggle label="Circuit breaker" price={prices?.circuitBreaker} on={slots.circuitBreaker} onChange={() => set({ circuitBreaker: !slots.circuitBreaker })} disabled={disabled} />
        </div>
      </div>
    </section>
  );
}
