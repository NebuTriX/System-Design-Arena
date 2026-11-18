import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  ClanRefSchema,
  DayMarkSchema,
  Format,
  PlayerRefSchema,
  RatingPointSchema,
  clanNameProblem,
  clanTag,
  handleProblem,
  heatmap,
  playerName,
  profileKey,
  ratingSeries,
  seriesPoints,
  tagProblem,
} from "../src";

describe("playerName", () => {
  it("prefers the handle and falls back like the server", () => {
    expect(playerName(create(PlayerRefSchema, { handle: "ana", playerId: "web-x1y2z3" }))).toBe("ana");
    expect(playerName(create(PlayerRefSchema, { playerId: "web-x1y2z3" }))).toBe("Player y2z3");
    expect(profileKey(create(PlayerRefSchema, { playerId: "web-x1y2z3" }))).toBe("web-x1y2z3");
  });
});

describe("handleProblem", () => {
  it("matches the server's rules", () => {
    expect(handleProblem("ana_99")).toBeUndefined();
    expect(handleProblem("ab")).toBeDefined();
    expect(handleProblem("has space")).toBeDefined();
  });
});

describe("ratingSeries", () => {
  it("starts at 1200 and keeps one format's games in order", () => {
    const history = [
      create(RatingPointSchema, { format: Format.BLITZ, rating: 1216 }),
      create(RatingPointSchema, { format: Format.QUICK_BUILD, rating: 1180 }),
      create(RatingPointSchema, { format: Format.BLITZ, rating: 1231 }),
    ];
    const s = ratingSeries(history, Format.BLITZ);
    expect(s.values).toEqual([1200, 1216, 1231]);
    expect([s.min, s.max]).toEqual([1200, 1231]);
    const pts = seriesPoints(s, 100, 40).split(" ");
    expect(pts).toHaveLength(3);
    // Higher ratings sit higher on the graph (smaller y).
    const y = (p: string | undefined) => Number(p?.split(",")[1]);
    expect(y(pts[2])).toBeLessThan(y(pts[0]));
  });
});

describe("heatmap", () => {
  it("lays out Monday-first weeks ending with today's week", () => {
    // 2026-11-18 is a Wednesday.
    const days = [
      create(DayMarkSchema, { date: "2026-11-16", solved: true }),
      create(DayMarkSchema, { date: "2026-11-17", solved: false }),
    ];
    const grid = heatmap(days, "2026-11-18", 2);
    expect(grid).toHaveLength(2);
    const week = grid[1]!;
    expect(week[0]).toEqual({ date: "2026-11-16", level: "solved" });
    expect(week[1]).toEqual({ date: "2026-11-17", level: "played" });
    expect(week[2]).toEqual({ date: "2026-11-18", level: "none" });
    expect(week[3]?.level).toBe("future");
    expect(grid[0]?.[0]?.date).toBe("2026-11-09");
  });
});

describe("clan rules", () => {
  it("match the server's name and tag rules", () => {
    expect(clanNameProblem("  Acme   Corp ")).toBeUndefined();
    expect(clanNameProblem("Ac")).toBeDefined();
    expect(clanNameProblem("!!!")).toBeDefined();
    expect(tagProblem("iitb")).toBeUndefined();
    expect(tagProblem("A")).toBeDefined();
    expect(tagProblem("AC-ME")).toBeDefined();
  });

  it("shows a tag in brackets, or nothing for no clan", () => {
    expect(clanTag(create(ClanRefSchema, { tag: "ACME" }))).toBe("[ACME]");
    expect(clanTag(undefined)).toBe("");
  });
});