// One flat line glyph per architecture part, drawn on a 24x24 grid so they match
// in the tray, the diagram and the replay. Colour comes from the caller (a token).
import { ComponentKind } from '@arena/core';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';

export function PartIcon({ kind, size = 24, color }: { kind: ComponentKind; size?: number; color: string }) {
  const line = { stroke: color, strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', fill: 'none' } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {glyph(kind, line)}
    </Svg>
  );
}

type Line = { stroke: string; strokeWidth: number; strokeLinecap: 'round'; strokeLinejoin: 'round'; fill: 'none' };

function glyph(kind: ComponentKind, line: Line) {
  switch (kind) {
    case ComponentKind.CLIENT:
      // A screen on a stand.
      return (
        <>
          <Rect x={3.5} y={4.5} width={17} height={11} rx={2} {...line} />
          <Path d="M9 20h6M12 15.5V20" {...line} />
        </>
      );
    case ComponentKind.CDN:
      // A globe: traffic served from the edge.
      return (
        <>
          <Circle cx={12} cy={12} r={9} {...line} />
          <Path d="M3 12h18" {...line} />
          <Path d="M12 3c3.2 3.2 3.2 14.8 0 18M12 3c-3.2 3.2-3.2 14.8 0 18" {...line} />
        </>
      );
    case ComponentKind.LOAD_BALANCER:
      // One in, three out.
      return (
        <>
          <Circle cx={5.5} cy={12} r={2} {...line} />
          <Path d="M7.5 12h4M11.5 12l4-6M11.5 12h4M11.5 12l4 6" {...line} />
          <Circle cx={18} cy={6} r={1.6} {...line} />
          <Circle cx={18} cy={12} r={1.6} {...line} />
          <Circle cx={18} cy={18} r={1.6} {...line} />
        </>
      );
    case ComponentKind.APP_SERVER:
      // Code brackets: where the work happens.
      return <Path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14" {...line} />;
    case ComponentKind.CACHE:
      // A bolt: fast memory.
      return <Path d="M13.5 3L5.5 13.5h6L10.5 21l8-10.5h-6L13.5 3z" {...line} />;
    case ComponentKind.SQL_DB:
      // The classic cylinder.
      return (
        <>
          <Ellipse cx={12} cy={6} rx={7} ry={3} {...line} />
          <Path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" {...line} />
        </>
      );
    case ComponentKind.NOSQL_DB:
      // Braces: documents, not tables.
      return (
        <Path
          d="M9 4C7 4 6 5 6 7v2c0 1.2-.8 2.5-2 3 1.2.5 2 1.8 2 3v2c0 2 1 3 3 3M15 4c2 0 3 1 3 3v2c0 1.2.8 2.5 2 3-1.2.5-2 1.8-2 3v2c0 2-1 3-3 3"
          {...line}
        />
      );
    case ComponentKind.QUEUE:
      // Boxes waiting in line, then out.
      return (
        <>
          <Rect x={2.5} y={8.5} width={5} height={7} rx={1.2} {...line} />
          <Rect x={9.5} y={8.5} width={5} height={7} rx={1.2} {...line} />
          <Path d="M17 12h4.5M19.5 9.5L22 12l-2.5 2.5" {...line} />
        </>
      );
    default:
      return <Circle cx={12} cy={12} r={8} {...line} />;
  }
}
