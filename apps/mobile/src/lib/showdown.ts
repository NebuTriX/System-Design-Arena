// Weekly Showdown words for the mobile screens. They say what the web pages
// say (apps/play/src/lib/showdown.ts and the showdown pages); the timing and
// shared labels live in @arena/core.
import {
  HackOutcome,
  ShowdownPhase,
  SubmissionStatus,
  type Entry,
  type GetShowdownResponse,
  type Hack,
  type HackPoints,
} from '@arena/core';

export type Tone = 'ok' | 'fail' | 'warn' | 'muted';

export const toneText: Record<Tone, string> = {
  ok: 'text-ok',
  fail: 'text-fail',
  warn: 'text-warn',
  muted: 'text-text-muted',
};

/** True while the server is still simulating an entry. */
export function scoring(e: Entry): boolean {
  return e.status === SubmissionStatus.QUEUED || e.status === SubmissionStatus.SIMULATING;
}

/** An entry's state in words, with a symbol so colour is not the only signal. */
export function entryStatus(e: Entry): { text: string; tone: Tone } {
  if (scoring(e)) return { text: 'Scoring…', tone: 'muted' };
  if (e.status === SubmissionStatus.FAILED) return { text: `✕ Could not run: ${e.error}`, tone: 'fail' };
  if (e.hackedBy) return { text: `⚡ Hacked: now ${e.hackedScore}`, tone: 'fail' };
  const failure = e.result?.failure;
  return failure ? { text: `▼ Fell at tick ${failure.tick}`, tone: 'warn' } : { text: '✓ Held', tone: 'ok' };
}

/** The score that counts for an entry: the hacked run's when a hack landed; undefined until scored. */
export function entryScore(e: Entry): number | undefined {
  if (scoring(e)) return undefined;
  return e.hackedBy ? e.hackedScore : e.result?.summary?.score;
}

/** True while the screen should poll: an entry is scoring or a hack is running. */
export function needsPolling(data: GetShowdownResponse | undefined): boolean {
  return !!data && (data.entries.some(scoring) || data.hacks.some((h) => h.outcome === HackOutcome.PENDING));
}

/** Why the caller cannot hack this entry, in the web app's words; undefined when they can. */
export function hackBlocked(entry: Entry, data: GetShowdownResponse, phase: ShowdownPhase, myId: string | undefined): string | undefined {
  if (myId && entry.player?.playerId === myId) return 'This is your own design.';
  if (phase !== ShowdownPhase.HACK) return 'Hacks open in the hacking phase.';
  if (!data.entries.some((e) => e.result)) return 'Only players with a scored design in this showdown can hack.';
  if (entry.hackedBy) return 'Someone already hacked this design.';
  if (entry.result?.failure) return 'This design already fell, so there is nothing left to break.';
  return undefined;
}

/** Points a hack earned its hacker: landed and missed carry points, the rest none. */
export function hackPointsFor(h: Hack, points: HackPoints | undefined): number {
  if (h.outcome === HackOutcome.LANDED) return points?.landed ?? 0;
  if (h.outcome === HackOutcome.MISSED) return points?.missed ?? 0;
  return 0;
}

/** The phase badge: a symbol and the token classes for its border and text. */
export function phaseBadge(phase: ShowdownPhase): { symbol: string; className: string } {
  if (phase === ShowdownPhase.HACK) return { symbol: '⚡', className: 'border-warn text-warn' };
  if (phase === ShowdownPhase.BUILD) return { symbol: '●', className: 'border-accent text-accent' };
  if (phase === ShowdownPhase.FINISHED) return { symbol: '✓', className: 'border-border text-text-muted' };
  return { symbol: '◷', className: 'border-border text-text-muted' };
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "Sunday 22 Nov, 20:00 India time" for a protobuf timestamp. The showdown is
 * scheduled in India time, so every device shows the same words; empty when unset.
 */
export function startText(ts: { seconds: bigint } | undefined): string {
  if (!ts) return '';
  const d = new Date(Number(ts.seconds) * 1000 + 5.5 * 3_600_000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${hh}:${mm} India time`;
}
