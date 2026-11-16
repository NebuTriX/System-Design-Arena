// What the app remembers about each match while the tab is open, so "try again"
// starts from the design you just submitted and shows the score to beat. In
// memory only; the server stays the record of results.
import type { Graph, Slots } from '@arena/core';

/** A match is played in the free-form builder (Blitz) or the slot builder (Quick Build); one of these is set. */
interface Memory {
  graph?: Graph;
  slots?: Slots;
  bestScore?: number;
}

const byMatch = new Map<string, Memory>();
const settled = new Map<string, number | undefined>();

export function recallGraph(matchId: string): Graph | undefined {
  return byMatch.get(matchId)?.graph;
}

export function recallSlots(matchId: string): Slots | undefined {
  return byMatch.get(matchId)?.slots;
}

export function bestScore(matchId: string): number | undefined {
  return byMatch.get(matchId)?.bestScore;
}

export function rememberGraph(matchId: string, graph: Graph): void {
  byMatch.set(matchId, { ...byMatch.get(matchId), graph });
}

export function rememberSlots(matchId: string, slots: Slots): void {
  byMatch.set(matchId, { ...byMatch.get(matchId), slots });
}

/** Records a scored submission once and returns the best score before it. */
export function settleScore(submissionId: string, matchId: string, score: number): number | undefined {
  if (settled.has(submissionId)) return settled.get(submissionId);
  const prev = byMatch.get(matchId);
  settled.set(submissionId, prev?.bestScore);
  byMatch.set(matchId, { ...prev, bestScore: Math.max(prev?.bestScore ?? 0, score) });
  return prev?.bestScore;
}
