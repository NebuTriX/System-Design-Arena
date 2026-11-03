// Typed view of tokens/tokens.json for app code (React Native styles, canvas and Pixi drawing).
// Components styled with Tailwind classes never need this; it exists for places that take raw colours.
import tokens from "../tokens/tokens.json";

export type ColorToken = keyof typeof tokens.color;
export type RankToken = keyof typeof tokens.rank;
export type ThemeMode = "dark" | "light";

const darkColors: Record<ColorToken, string> = tokens.color;
const lightColors: Record<ColorToken, string> = { ...tokens.color, ...tokens.colorLight };

export const colors = { dark: darkColors, light: lightColors } as const;
export const rankColors: Record<RankToken, string> = tokens.rank;
export const glow = tokens.glow;
export const fonts = tokens.font;
export const motion = tokens.motion;

export function color(mode: ThemeMode, name: ColorToken): string {
  return colors[mode][name];
}

/** Converts "#RRGGBB" to a 0xRRGGBB number, the form PixiJS takes. */
export function hexToNumber(hex: string): number {
  return Number.parseInt(hex.replace("#", ""), 16);
}

/** The accent glow as an rgba() string. */
export function glowColor(): string {
  const n = hexToNumber(tokens.glow.accent.color);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${tokens.glow.accent.opacity})`;
}
