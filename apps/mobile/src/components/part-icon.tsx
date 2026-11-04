// One flat line glyph per architecture part, so they match in the tray, the
// canvas and the replay. The shapes live in @arena/core so web draws the same
// ones. Colour comes from the caller (a token).
import { GLYPH_STROKE, partGlyph, type ComponentKind } from '@arena/core';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';

export function PartIcon({ kind, size = 24, color }: { kind: ComponentKind; size?: number; color: string }) {
  const line = { stroke: color, strokeWidth: GLYPH_STROKE, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {partGlyph(kind).map((s, i) => {
        switch (s.t) {
          case 'rect':
            return <Rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} {...line} />;
          case 'circle':
            return <Circle key={i} cx={s.cx} cy={s.cy} r={s.r} {...line} />;
          case 'ellipse':
            return <Ellipse key={i} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} {...line} />;
          case 'path':
            return <Path key={i} d={s.d} {...line} />;
        }
      })}
    </Svg>
  );
}
