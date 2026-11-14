import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  ComponentKind,
  DailyPlaySchema,
  DesignSchema,
  DiagnosisSchema,
  FixMoveSchema,
  FixSchema,
  LogCode,
  LogLineSchema,
  MoveKind,
  StreakSchema,
  dailyMarks,
  logText,
  moveText,
  partName,
  shareText,
} from "../src";

const design = create(DesignSchema, {
  nodes: [
    { id: "client", kind: ComponentKind.CLIENT, replicas: 1 },
    { id: "app", kind: ComponentKind.APP_SERVER, replicas: 2 },
    { id: "users", kind: ComponentKind.SQL_DB, replicas: 1 },
    { id: "orders", kind: ComponentKind.SQL_DB, replicas: 1 },
  ],
});

describe("partName", () => {
  it("names a part by its kind, with its ID only when the kind repeats", () => {
    expect(partName(design, "app")).toBe("App servers");
    expect(partName(design, "orders")).toBe("SQL database (orders)");
    expect(partName(design, "gone")).toBe("gone");
  });
});

describe("logText", () => {
  it("writes each code with its part and number", () => {
    const line = (code: LogCode, nodeId: string, value: number) =>
      logText(create(LogLineSchema, { code, nodeId, value, tick: 3 }), design);
    expect(line(LogCode.DROPPING, "app", 40)).toEqual({ text: "App servers dropping 40% of requests", tone: "fail" });
    expect(line(LogCode.DROPPING, "app", 0).text).toBe("App servers failing, stalled by its calls");
    expect(line(LogCode.TRAFFIC_JUMP, "", 120).text).toBe("Incoming traffic up 120% in a second");
    expect(line(LogCode.RECOVERED, "users", 0).tone).toBe("ok");
  });
});

describe("moveText", () => {
  it("says what each move does", () => {
    const move = (kind: MoveKind, nodeId = "") => moveText(create(FixMoveSchema, { kind, nodeId }), design);
    expect(move(MoveKind.REPLICA, "app")).toBe("Add a replica to App servers");
    expect(move(MoveKind.CACHE, "users")).toBe("Put a cache in front of SQL database (users)");
    expect(move(MoveKind.FAILOVER)).toBe("Turn on failover");
  });
});

describe("shareText", () => {
  it("marks each step and never names the answer", () => {
    const play = create(DailyPlaySchema, {
      diagnosis: create(DiagnosisSchema, { partCorrect: true, causeCorrect: false, elapsedMs: 68_000, answerPartId: "users" }),
      fix: create(FixSchema, { held: true }),
    });
    const text = shareText(12, play, create(StreakSchema, { current: 4 }));
    expect(text).toBe("Daily Outage #12\nWhere ✓  Why ✕  Fix ✓\n1:08 · 4 day streak");
    expect(text).not.toContain("users");
  });

  it("shows an untried fix and running out of time", () => {
    const play = create(DailyPlaySchema, { diagnosis: create(DiagnosisSchema, { timedOut: true }) });
    expect(dailyMarks(play)).toEqual({ where: false, why: false, fix: undefined });
    expect(shareText(1, play, create(StreakSchema, { current: 1 }))).toBe(
      "Daily Outage #1\nWhere ✕  Why ✕  Fix –\nout of time · 1 day streak",
    );
  });
});
