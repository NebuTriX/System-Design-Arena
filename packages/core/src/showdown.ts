// Weekly Showdown words and timing, shared by web and mobile. The server
// decides phases; clients use these to count down between refreshes.
import { fromJsonString } from '@bufbuild/protobuf';
import { timestampMs } from '@bufbuild/protobuf/wkt';

import {
  HackOutcome,
  ShowdownEventSchema,
  ShowdownPhase,
  type ShowdownEvent,
  type WeeklyShowdown,
} from './gen/arena/v1/showdown_pb';

export const phaseLabel: Record<ShowdownPhase, string> = {
  [ShowdownPhase.UNSPECIFIED]: '',
  [ShowdownPhase.UPCOMING]: 'Starts soon',
  [ShowdownPhase.BUILD]: 'Build phase',
  [ShowdownPhase.HACK]: 'Hacking phase',
  [ShowdownPhase.FINISHED]: 'Finished',
};

/** The phase at a moment, from the showdown's times. */
export function phaseAt(sd: WeeklyShowdown, now: number): ShowdownPhase {
  if (!sd.starts || !sd.hackStarts || !sd.ends) return sd.phase;
  if (now < timestampMs(sd.starts)) return ShowdownPhase.UPCOMING;
  if (now < timestampMs(sd.hackStarts)) return ShowdownPhase.BUILD;
  if (now < timestampMs(sd.ends)) return ShowdownPhase.HACK;
  return ShowdownPhase.FINISHED;
}

/** When the current phase ends and what comes next; undefined once finished. */
export function nextChange(sd: WeeklyShowdown, now: number): { at: number; label: string } | undefined {
  switch (phaseAt(sd, now)) {
    case ShowdownPhase.UPCOMING:
      return sd.starts && { at: timestampMs(sd.starts), label: 'Starts in' };
    case ShowdownPhase.BUILD:
      return sd.hackStarts && { at: timestampMs(sd.hackStarts), label: 'Hacking opens in' };
    case ShowdownPhase.HACK:
      return sd.ends && { at: timestampMs(sd.ends), label: 'Ends in' };
  }
  return undefined;
}

/** A countdown: "2d 4h", "3:05:09" or "4:07". Never negative. */
export function countdownText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${m}:${pad(sec)}`;
}

/** A standing's scenario score; -1 means nothing scored yet. */
export function scenarioScoreText(score: number): string {
  return score < 0 ? '–' : String(score);
}

export const hackOutcomeLabel: Record<HackOutcome, string> = {
  [HackOutcome.UNSPECIFIED]: '',
  [HackOutcome.PENDING]: 'Running…',
  [HackOutcome.LANDED]: 'Landed',
  [HackOutcome.MISSED]: 'Missed',
  [HackOutcome.BEATEN]: 'Someone got there first',
  [HackOutcome.VOID]: 'Could not run',
};

export type HackTone = 'ok' | 'fail' | 'info';

/** How a hack's outcome is marked, from the hacker's side. */
export const hackOutcomeTone: Record<HackOutcome, HackTone> = {
  [HackOutcome.UNSPECIFIED]: 'info',
  [HackOutcome.PENDING]: 'info',
  [HackOutcome.LANDED]: 'ok',
  [HackOutcome.MISSED]: 'fail',
  [HackOutcome.BEATEN]: 'info',
  [HackOutcome.VOID]: 'info',
};

/** Points as shown next to a hack: "+100", "−25", "0". */
export function pointsText(points: number): string {
  if (points > 0) return `+${points}`;
  if (points < 0) return `−${-points}`;
  return '0';
}

/** The live socket URL for a showdown on an API base URL (http → ws). */
export function liveUrl(apiBase: string, showdownId: string): string {
  return `${apiBase.replace(/^http/, 'ws').replace(/\/$/, '')}/live/showdown/${encodeURIComponent(showdownId)}`;
}

/** Reads a live socket frame; undefined when it is not a showdown event. */
export function parseShowdownEvent(text: string): ShowdownEvent | undefined {
  try {
    return fromJsonString(ShowdownEventSchema, text, { ignoreUnknownFields: true });
  } catch {
    return undefined;
  }
}

/** How long to wait before reconnecting a dropped live socket: 1 s doubling to 30 s. */
export function reconnectDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
}
