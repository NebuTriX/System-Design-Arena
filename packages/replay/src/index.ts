// Replay data model shared by web (PixiJS) and mobile. Mirrors the simulator's structured output.
export type Health = "ok" | "warn" | "fail";

export interface ReplayTick {
  t: number;
  components: Record<string, { health: Health; load: number }>;
}

export interface Replay {
  matchId: string;
  seed: string;
  ticks: ReplayTick[];
  /** Tick index of the failure moment, if the design collapsed. */
  failureTick?: number;
}
