// One flat line glyph per architecture part, on a 24x24 grid, as plain shapes so the mobile (react-native-svg) and
// web (DOM SVG) icons draw exactly the same thing. Stroke only: colour, width 1.75, round caps and joins.
import { ComponentKind } from "./gen/arena/v1/sim_pb";

export type GlyphShape =
  | { t: "rect"; x: number; y: number; w: number; h: number; rx: number }
  | { t: "circle"; cx: number; cy: number; r: number }
  | { t: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { t: "path"; d: string };

export const GLYPH_STROKE = 1.75;

export function partGlyph(kind: ComponentKind): GlyphShape[] {
  switch (kind) {
    case ComponentKind.CLIENT:
      // A screen on a stand.
      return [
        { t: "rect", x: 3.5, y: 4.5, w: 17, h: 11, rx: 2 },
        { t: "path", d: "M9 20h6M12 15.5V20" },
      ];
    case ComponentKind.CDN:
      // A globe: traffic served from the edge.
      return [
        { t: "circle", cx: 12, cy: 12, r: 9 },
        { t: "path", d: "M3 12h18" },
        { t: "path", d: "M12 3c3.2 3.2 3.2 14.8 0 18M12 3c-3.2 3.2-3.2 14.8 0 18" },
      ];
    case ComponentKind.LOAD_BALANCER:
      // One in, three out.
      return [
        { t: "circle", cx: 5.5, cy: 12, r: 2 },
        { t: "path", d: "M7.5 12h4M11.5 12l4-6M11.5 12h4M11.5 12l4 6" },
        { t: "circle", cx: 18, cy: 6, r: 1.6 },
        { t: "circle", cx: 18, cy: 12, r: 1.6 },
        { t: "circle", cx: 18, cy: 18, r: 1.6 },
      ];
    case ComponentKind.APP_SERVER:
      // Code brackets: where the work happens.
      return [{ t: "path", d: "M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14" }];
    case ComponentKind.CACHE:
      // A bolt: fast memory.
      return [{ t: "path", d: "M13.5 3L5.5 13.5h6L10.5 21l8-10.5h-6L13.5 3z" }];
    case ComponentKind.SQL_DB:
      // The classic cylinder.
      return [
        { t: "ellipse", cx: 12, cy: 6, rx: 7, ry: 3 },
        { t: "path", d: "M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" },
      ];
    case ComponentKind.NOSQL_DB:
      // Braces: documents, not tables.
      return [
        {
          t: "path",
          d: "M9 4C7 4 6 5 6 7v2c0 1.2-.8 2.5-2 3 1.2.5 2 1.8 2 3v2c0 2 1 3 3 3M15 4c2 0 3 1 3 3v2c0 1.2.8 2.5 2 3-1.2.5-2 1.8-2 3v2c0 2-1 3-3 3",
        },
      ];
    case ComponentKind.QUEUE:
      // Boxes waiting in line, then out.
      return [
        { t: "rect", x: 2.5, y: 8.5, w: 5, h: 7, rx: 1.2 },
        { t: "rect", x: 9.5, y: 8.5, w: 5, h: 7, rx: 1.2 },
        { t: "path", d: "M17 12h4.5M19.5 9.5L22 12l-2.5 2.5" },
      ];
    default:
      return [{ t: "circle", cx: 12, cy: 12, r: 8 }];
  }
}
