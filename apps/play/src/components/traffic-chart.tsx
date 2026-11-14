// A small chart of how a match's traffic moves, drawn from the scenario.
import { trafficCurve, type Scenario } from '@arena/core';

const W = 240;
const H = 48;

export function TrafficChart({ scenario, className = '' }: { scenario: Scenario; className?: string }) {
  const curve = trafficCurve(scenario);
  const step = W / Math.max(curve.length - 1, 1);
  const points = curve.map((v, i) => `${(i * step).toFixed(1)},${(H - 2 - v * (H - 4)).toFixed(1)}`);
  const line = points.join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden className={`h-12 w-full ${className}`}>
      <polygon points={`0,${H} ${line} ${W},${H}`} className="fill-flow" opacity={0.15} />
      <polyline points={line} fill="none" strokeWidth={2} vectorEffect="non-scaling-stroke" className="stroke-flow" />
    </svg>
  );
}
