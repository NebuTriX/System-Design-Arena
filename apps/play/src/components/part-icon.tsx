// The same line glyphs as the mobile app, from the shapes in @arena/core.
import { GLYPH_STROKE, partGlyph, type ComponentKind } from '@arena/core';

export function PartIcon({ kind, size = 24, className = '' }: { kind: ComponentKind; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={GLYPH_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round">
      {partGlyph(kind).map((s, i) => {
        switch (s.t) {
          case 'rect':
            return <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.rx} />;
          case 'circle':
            return <circle key={i} cx={s.cx} cy={s.cy} r={s.r} />;
          case 'ellipse':
            return <ellipse key={i} cx={s.cx} cy={s.cy} rx={s.rx} ry={s.ry} />;
          case 'path':
            return <path key={i} d={s.d} />;
        }
      })}
    </svg>
  );
}
