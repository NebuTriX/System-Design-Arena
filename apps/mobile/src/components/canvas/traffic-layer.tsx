// Requests moving along the links. Particle positions are computed on the UI
// thread from one shared clock, so the JS thread stays free while a replay
// plays. Positions depend only on time, so every replay looks the same.
import { isDroppedParticle, sampleCurve, type Curve, type FlowStyle } from '@arena/core';
import { color } from '@arena/config';
import { useMemo } from 'react';
import { Circle, G } from 'react-native-svg';
import Animated, { useAnimatedProps, useFrameCallback, useSharedValue, type SharedValue } from 'react-native-reanimated';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const SAMPLES = 24;

export interface FlowLink {
  key: string;
  curve: Curve;
  length: number;
  style: FlowStyle;
}

function Particle({
  pts,
  clock,
  speed,
  length,
  offset,
  fill,
}: {
  pts: number[];
  clock: SharedValue<number>;
  speed: number;
  length: number;
  offset: number;
  fill: string;
}) {
  const props = useAnimatedProps(() => {
    let t = (clock.value * speed) / length + offset;
    t -= Math.floor(t);
    const segs = pts.length / 2 - 1;
    const f = t * segs;
    const i = Math.min(Math.floor(f), segs - 1);
    const k = f - i;
    return {
      cx: pts[2 * i] + (pts[2 * i + 2] - pts[2 * i]) * k,
      cy: pts[2 * i + 1] + (pts[2 * i + 3] - pts[2 * i + 1]) * k,
    };
  });
  return <AnimatedCircle r={3} fill={fill} animatedProps={props} />;
}

export function TrafficLayer({ links, running }: { links: FlowLink[]; running: boolean }) {
  const clock = useSharedValue(0);
  useFrameCallback((frame) => {
    clock.value += (frame.timeSincePreviousFrame ?? 0) / 1000;
  }, running);

  const flat = useMemo(
    () => new Map(links.map((l) => [l.key, sampleCurve(l.curve, SAMPLES).flatMap((p) => [p.x, p.y])])),
    [links],
  );
  const ok = color('dark', 'flow');
  const bad = color('dark', 'fail');

  return (
    <G>
      {links.flatMap((l) =>
        Array.from({ length: l.style.particles }, (_, i) => (
          <Particle
            key={`${l.key}:${i}`}
            pts={flat.get(l.key) ?? []}
            clock={clock}
            speed={l.style.speed}
            length={Math.max(l.length, 1)}
            offset={i / l.style.particles}
            fill={isDroppedParticle(l.style, i) ? bad : ok}
          />
        )),
      )}
    </G>
  );
}
