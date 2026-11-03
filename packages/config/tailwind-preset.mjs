// Tailwind preset shared by apps/play, apps/site and (through NativeWind) apps/mobile.
// Themeable colours point at CSS variables from tokens.css so the light theme is a class switch;
// status, accent, flow and rank colours are the same in both themes.
import { readFileSync } from "node:fs";

const tokens = JSON.parse(readFileSync(new URL("./tokens/tokens.json", import.meta.url), "utf8"));

const themed = new Set(Object.keys(tokens.colorLight).filter((k) => !k.startsWith("$")));

const colors = Object.fromEntries(
  Object.entries(tokens.color).map(([name, hex]) => [name, themed.has(name) ? `var(--color-${name})` : hex]),
);

function rgba(hex, opacity) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
}

export default {
  theme: {
    extend: {
      colors: { ...colors, rank: tokens.rank },
      fontFamily: {
        // Fontsource registers the variable fonts as "Geist Variable" / "Geist Mono Variable".
        sans: ["Geist Variable", tokens.font.sans, "system-ui", "sans-serif"],
        mono: ["Geist Mono Variable", tokens.font.mono, "ui-monospace", "monospace"],
      },
      transitionDuration: {
        fast: `${tokens.motion.fast}ms`,
        base: `${tokens.motion.base}ms`,
      },
      boxShadow: {
        glow: `0 0 0 3px ${rgba(tokens.glow.accent.color, tokens.glow.accent.opacity)}`,
      },
    },
  },
};
