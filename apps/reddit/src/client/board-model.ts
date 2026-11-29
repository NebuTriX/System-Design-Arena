// The drag-and-drop board's rules, kept apart from React so they can be tested.
// The board is still the Quick Build path (Slots): every drop or lift maps to a
// slot change, so par, the server's design check and the calendar are untouched.
import {
  ComponentKind,
  MAX_APP_REPLICAS,
  MAX_DB_REPLICAS,
  buildDesign,
  designCost,
  priceOf,
  type Prices,
  type Slots,
} from '@arena/core';

/** Something in the tray. */
export type Part = 'cdn' | 'lb' | 'app' | 'cache' | 'sql' | 'nosql' | 'failover' | 'retryBackoff' | 'circuitBreaker';

/** A place on the board a part can go. */
export type Socket = 'cdn' | 'lb' | 'app' | 'cache' | 'db' | 'failover' | 'retryBackoff' | 'circuitBreaker';

export const TRAY: Part[] = ['cdn', 'lb', 'app', 'cache', 'sql', 'nosql', 'failover', 'retryBackoff', 'circuitBreaker'];

/** The request path, top to bottom, as sockets. Users sit above it. */
export const PATH: Socket[] = ['cdn', 'lb', 'app', 'cache', 'db'];
export const SHIELDS: Socket[] = ['failover', 'retryBackoff', 'circuitBreaker'];

export const partName: Record<Part, string> = {
  cdn: 'CDN',
  lb: 'Load balancer',
  app: 'App server',
  cache: 'Cache',
  sql: 'SQL database',
  nosql: 'NoSQL database',
  failover: 'Failover',
  retryBackoff: 'Retry + backoff',
  circuitBreaker: 'Circuit breaker',
};

export const partShort: Record<Part, string> = {
  cdn: 'CDN',
  lb: 'Balancer',
  app: 'App',
  cache: 'Cache',
  sql: 'SQL',
  nosql: 'NoSQL',
  failover: 'Failover',
  retryBackoff: 'Retry',
  circuitBreaker: 'Breaker',
};

export const socketName: Record<Socket, string> = {
  cdn: 'Edge',
  lb: 'Front door',
  app: 'App servers',
  cache: 'Cache',
  db: 'Database',
  failover: 'Failover',
  retryBackoff: 'Retry',
  circuitBreaker: 'Breaker',
};

/** The engine kind a part draws as; resilience settings have none. */
export const partKind: Partial<Record<Part, ComponentKind>> = {
  cdn: ComponentKind.CDN,
  lb: ComponentKind.LOAD_BALANCER,
  app: ComponentKind.APP_SERVER,
  cache: ComponentKind.CACHE,
  sql: ComponentKind.SQL_DB,
  nosql: ComponentKind.NOSQL_DB,
};

export function socketOf(part: Part): Socket {
  return part === 'sql' || part === 'nosql' ? 'db' : part;
}

/** What one more of this part adds to the bill. */
export function partPrice(part: Part, prices: Prices | undefined): number {
  if (!prices) return 0;
  const kind = partKind[part];
  if (kind !== undefined) return priceOf(prices, kind);
  return prices[part as 'failover' | 'retryBackoff' | 'circuitBreaker'];
}

export type DropOutcome =
  | { ok: true; slots: Slots; verb: 'added' | 'swapped' }
  | { ok: false; reason: 'full' | 'have' };

/** Put a part on the board. Databases stack replicas of the same kind and swap the other kind in place. */
export function drop(s: Slots, part: Part): DropOutcome {
  switch (part) {
    case 'cdn':
    case 'lb':
    case 'cache':
    case 'failover':
    case 'retryBackoff':
    case 'circuitBreaker':
      return s[part] ? { ok: false, reason: 'have' } : { ok: true, slots: { ...s, [part]: true }, verb: 'added' };
    case 'app':
      return s.appReplicas >= MAX_APP_REPLICAS ? { ok: false, reason: 'full' } : { ok: true, slots: { ...s, appReplicas: s.appReplicas + 1 }, verb: 'added' };
    case 'sql':
    case 'nosql':
      if (s.db !== part) return { ok: true, slots: { ...s, db: part }, verb: 'swapped' };
      return s.dbReplicas >= MAX_DB_REPLICAS ? { ok: false, reason: 'full' } : { ok: true, slots: { ...s, dbReplicas: s.dbReplicas + 1 }, verb: 'added' };
  }
}

export function canDrop(s: Slots, part: Part): boolean {
  return drop(s, part).ok;
}

/** Take one of a socket's parts off. App servers and the database never go below one. */
export function lift(s: Slots, socket: Socket): Slots | undefined {
  switch (socket) {
    case 'app':
      return s.appReplicas > 1 ? { ...s, appReplicas: s.appReplicas - 1 } : undefined;
    case 'db':
      return s.dbReplicas > 1 ? { ...s, dbReplicas: s.dbReplicas - 1 } : undefined;
    default:
      return s[socket] ? { ...s, [socket]: false } : undefined;
  }
}

/** How many parts sit in a socket (replicas for stacks, 0 or 1 otherwise). */
export function filled(s: Slots, socket: Socket): number {
  if (socket === 'app') return s.appReplicas;
  if (socket === 'db') return s.dbReplicas;
  return s[socket] ? 1 : 0;
}

/** The part that sits in a socket. */
export function partIn(s: Slots, socket: Socket): Part {
  return socket === 'db' ? s.db : socket;
}

export function cost(s: Slots, prices: Prices | undefined): number {
  return designCost(buildDesign(s), prices);
}

/** Whether a drop would still fit the budget. */
export function affordable(s: Slots, part: Part, prices: Prices | undefined, budget: number): boolean {
  const out = drop(s, part);
  return out.ok && (budget <= 0 || cost(out.slots, prices) <= budget);
}
