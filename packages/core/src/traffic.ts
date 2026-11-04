// How traffic is drawn on the canvas: link thickness, particle count and speed from the server's per-link counts.
// Shared by mobile and web so a replay reads the same on both. Particle positions depend only on time, never on
// randomness, so a replay always looks the same.
import { CLIENT_ID, type Graph } from "./graph";

export interface FlowStyle {
  /** Stroke width in canvas units. */
  width: number;
  /** Particles on the link at once. */
  particles: number;
  /** Particles in each run of `particles` drawn as dropped (red). */
  dropped: number;
  /** Canvas units per second. */
  speed: number;
}

export const IDLE_FLOW: FlowStyle = { width: 1.5, particles: 2, dropped: 0, speed: 36 };
export const NO_FLOW: FlowStyle = { width: 1, particles: 0, dropped: 0, speed: 0 };

const MAX_PARTICLES = 8;

/**
 * Style for a link carrying `sent` requests a tick, on a log scale against the busiest link (`peak`), so a link with
 * ten times the traffic looks clearly busier without the quiet ones vanishing. `lossShare` (0..1) is the share of
 * this link's traffic that was lost: shed on the way or dropped by the part it leads to.
 */
export function flowStyle(sent: number, peak: number, lossShare = 0): FlowStyle {
  if (sent <= 0 && lossShare <= 0) return NO_FLOW;
  const norm = peak > 0 ? Math.min(Math.log1p(Math.max(sent, 0)) / Math.log1p(peak), 1) : 0;
  const particles = Math.max(1, Math.round(2 + (MAX_PARTICLES - 2) * norm));
  const loss = Math.min(Math.max(lossShare, 0), 1);
  return {
    width: 1.5 + 4.5 * norm,
    particles,
    dropped: loss > 0 ? Math.max(1, Math.round(particles * loss)) : 0,
    speed: 50 + 90 * norm,
  };
}

/** Where (0..1 along the link) particle i of n is at `seconds`, for a link `length` units long. */
export function particleT(seconds: number, style: FlowStyle, length: number, i: number): number {
  if (style.particles === 0 || length <= 0) return 0;
  const t = (seconds * style.speed) / length + i / style.particles;
  return t - Math.floor(t);
}

/** Whether particle i is one of the dropped ones; they are spread out rather than bunched. */
export function isDroppedParticle(style: FlowStyle, i: number): boolean {
  if (style.dropped === 0) return false;
  const every = style.particles / style.dropped;
  return Math.floor(i % every) === 0;
}

/** For each edge, whether traffic from the client can reach it. Used to show a quiet flow while building. */
export function liveEdges(g: Graph): boolean[] {
  const reached = new Set([CLIENT_ID]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of g.edges) {
      if (reached.has(e.from) && !reached.has(e.to)) {
        reached.add(e.to);
        grew = true;
      }
    }
  }
  return g.edges.map((e) => reached.has(e.from));
}
