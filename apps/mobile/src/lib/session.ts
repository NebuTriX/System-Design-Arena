// What the app remembers about each match while it is open, so "try again" can
// start from the design you just submitted and show the score to beat. In memory
// only: a restart forgets it, and the server stays the record of results.
import type { Graph } from '@arena/core';

import type { Slots } from '@/lib/design';

/** A match is played either in the slot builder (Quick Build) or the free-form one (Blitz); only one of these is set. */
interface Memory {
  slots?: Slots;
  graph?: Graph;
  bestScore?: number;
  attempts: number;
}

const byMatch = new Map<string, Memory>();

export function recallMatch(matchId: string): Memory | undefined {
  return byMatch.get(matchId);
}

export function rememberSubmission(matchId: string, slots: Slots): void {
  const prev = byMatch.get(matchId);
  byMatch.set(matchId, { slots, bestScore: prev?.bestScore, attempts: (prev?.attempts ?? 0) + 1 });
}

export function rememberGraph(matchId: string, graph: Graph): void {
  const prev = byMatch.get(matchId);
  byMatch.set(matchId, { graph, bestScore: prev?.bestScore, attempts: (prev?.attempts ?? 0) + 1 });
}

const settled = new Map<string, number | undefined>();

/**
 * Records a scored submission and returns the best score the player had on this
 * match before it. Safe to call on every render: the first call for a
 * submission does the work and later calls return the same answer.
 */
export function settleScore(submissionId: string, matchId: string, score: number): number | undefined {
  if (settled.has(submissionId)) return settled.get(submissionId);
  const prev = byMatch.get(matchId);
  const before = prev?.bestScore;
  settled.set(submissionId, before);
  if (prev) byMatch.set(matchId, { ...prev, bestScore: Math.max(before ?? 0, score) });
  return before;
}
