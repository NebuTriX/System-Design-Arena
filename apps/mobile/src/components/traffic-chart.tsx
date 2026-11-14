// A small chart of how a match's traffic moves, drawn from the scenario.
import { color } from '@arena/config';
import { trafficCurve, type Scenario } from '@arena/core';
import Svg, { Polygon, Polyline } from 'react-native-svg';

const W = 240;
const H = 48;

export function TrafficChart({ scenario }: { scenario: Scenario }) {
  const curve = trafficCurve(scenario);
  const step = W / Math.max(curve.length - 1, 1);
  const line = curve.map((v, i) => `${(i * step).toFixed(1)},${(H - 2 - v * (H - 4)).toFixed(1)}`).join(' ');
  const flow = color('dark', 'flow');
  return (
    <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Polygon points={`0,${H} ${line} ${W},${H}`} fill={flow} fillOpacity={0.15} />
      <Polyline points={line} fill="none" stroke={flow} strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </Svg>
  );
}
