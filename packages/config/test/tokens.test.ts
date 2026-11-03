import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import preset from "../tailwind-preset.mjs";
import { color, colors, glowColor, hexToNumber, rankColors } from "../src/index";
import tokens from "../tokens/tokens.json";

const hex = /^#[0-9A-F]{6}$/;

describe("tokens", () => {
  it("are all six-digit hex", () => {
    const all = [
      ...Object.values(tokens.color),
      ...Object.values(tokens.rank),
      tokens.glow.accent.color,
      ...Object.entries(tokens.colorLight)
        .filter(([k]) => !k.startsWith("$"))
        .map(([, v]) => v),
    ];
    for (const v of all) expect(v).toMatch(hex);
  });

  it("light theme only overrides tokens that exist in dark", () => {
    for (const k of Object.keys(tokens.colorLight).filter((k) => !k.startsWith("$"))) {
      expect(tokens.color).toHaveProperty(k);
    }
  });

  it("keeps accent and status colours the same in both themes", () => {
    for (const k of ["accent", "accent-hover", "ok", "warn", "fail", "flow"] as const) {
      expect(colors.light[k]).toBe(colors.dark[k]);
    }
  });

  it("has the seven rank colours from the design system", () => {
    expect(Object.keys(rankColors)).toEqual(["intern", "junior", "sde", "senior", "staff", "principal", "distinguished"]);
  });

  it("looks colours up by mode", () => {
    expect(color("dark", "bg")).toBe("#0B0D12");
    expect(color("light", "bg")).not.toBe("#0B0D12");
  });

  it("converts hex for Pixi and builds the glow", () => {
    expect(hexToNumber("#8B5CF6")).toBe(0x8b5cf6);
    expect(glowColor()).toBe("rgba(139, 92, 246, 0.2)");
  });
});

describe("tailwind preset", () => {
  const extend = preset.theme.extend;

  it("routes themeable colours through CSS variables and keeps the rest literal", () => {
    expect(extend.colors.bg).toBe("var(--color-bg)");
    expect(extend.colors["text-muted"]).toBe("var(--color-text-muted)");
    expect(extend.colors.accent).toBe(tokens.color.accent);
    expect(extend.colors.rank).toEqual(tokens.rank);
  });

  it("exposes fonts and motion durations", () => {
    expect(extend.fontFamily.mono).toContain("Geist Mono");
    expect(extend.fontFamily.sans).toContain("Geist Sans");
    expect(extend.transitionDuration.fast).toBe("150ms");
    expect(extend.transitionDuration.base).toBe("250ms");
  });
});

describe("tokens.css", () => {
  it("is current", () => {
    expect(() =>
      execFileSync(process.execPath, ["scripts/build-tokens.mjs", "--check"], { stdio: "pipe" }),
    ).not.toThrow();
  });
});
