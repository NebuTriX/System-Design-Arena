import { describe, expect, it } from "vitest";
import { DEFAULT_RATING, K_FACTOR, RANKS, expectedScore, nextRating, rankOf } from "../src/rating";

describe("rankOf", () => {
  it("starts a new player as a Junior", () => {
    expect(rankOf(DEFAULT_RATING).name).toBe("Junior");
  });

  it("covers every rating, lowest to highest", () => {
    expect(rankOf(0).token).toBe("intern");
    expect(rankOf(1099).token).toBe("intern");
    expect(rankOf(1300).token).toBe("sde");
    expect(rankOf(5000).token).toBe("principal");
    for (const r of RANKS.slice(1)) expect(rankOf(r.min).token).toBe(r.token);
  });
});

describe("expectedScore", () => {
  it("is 0.5 between equal ratings", () => {
    expect(expectedScore(1200, 1200)).toBe(0.5);
  });

  it("is 10/11 at +400 and 1/11 at -400", () => {
    expect(expectedScore(1600, 1200)).toBeCloseTo(10 / 11, 10);
    expect(expectedScore(1200, 1600)).toBeCloseTo(1 / 11, 10);
  });

  it("sums to 1 for the two players", () => {
    expect(expectedScore(1350, 1100) + expectedScore(1100, 1350)).toBeCloseTo(1, 10);
  });

  it("rises with the rating gap", () => {
    expect(expectedScore(1300, 1200)).toBeGreaterThan(expectedScore(1250, 1200));
  });
});

describe("nextRating", () => {
  it("moves half of K for an even match", () => {
    expect(nextRating(DEFAULT_RATING, DEFAULT_RATING, 1)).toBe(DEFAULT_RATING + K_FACTOR / 2);
    expect(nextRating(DEFAULT_RATING, DEFAULT_RATING, 0)).toBe(DEFAULT_RATING - K_FACTOR / 2);
  });

  it("leaves an even match unchanged on a draw", () => {
    expect(nextRating(1500, 1500, 0.5)).toBe(1500);
  });

  it("rewards an upset more than an expected win", () => {
    const upset = nextRating(1200, 1600, 1) - 1200;
    const expected = nextRating(1600, 1200, 1) - 1600;
    expect(upset).toBeGreaterThan(expected);
    expect(expected).toBeGreaterThanOrEqual(0);
  });

  it("is zero-sum within rounding", () => {
    const a = nextRating(1400, 1250, 1);
    const b = nextRating(1250, 1400, 0);
    expect(Math.abs(a - 1400 + (b - 1250))).toBeLessThanOrEqual(1);
  });

  it("returns whole numbers", () => {
    expect(Number.isInteger(nextRating(1337, 1291, 1))).toBe(true);
  });
});
