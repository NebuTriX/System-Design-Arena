// Words for Daily Outage, shared by web and mobile: the incident log, the fix
// moves, part names and the share text. The server sends codes; this writes them.
import { LogCode, MoveKind, type DailyPlay, type FixMove, type LogLine, type Streak } from './gen/arena/v1/daily_pb';
import type { Design } from './gen/arena/v1/sim_pb';
import { clock, kindLabel } from './labels';

/**
 * A part's name for the player: its kind ("Cache"), with its ID when the design
 * has more than one of that kind.
 */
export function partName(design: Design | undefined, id: string): string {
  const node = design?.nodes.find((n) => n.id === id);
  if (!node) return id;
  const label = kindLabel[node.kind] ?? id;
  const twins = design?.nodes.filter((n) => n.kind === node.kind).length ?? 0;
  return twins > 1 ? `${label} (${id})` : label;
}

export type LogTone = 'fail' | 'warn' | 'ok' | 'info';

const logTone: Record<LogCode, LogTone> = {
  [LogCode.UNSPECIFIED]: 'info',
  [LogCode.HOT]: 'warn',
  [LogCode.DROPPING]: 'fail',
  [LogCode.RECOVERED]: 'ok',
  [LogCode.LOAD_JUMP]: 'warn',
  [LogCode.SERVED_FELL]: 'warn',
  [LogCode.SLOW]: 'warn',
  [LogCode.TRAFFIC_JUMP]: 'info',
};

/** One incident log line in words, with a tone for its marker. */
export function logText(line: LogLine, design: Design | undefined): { text: string; tone: LogTone } {
  const name = partName(design, line.nodeId);
  const v = line.value;
  let text: string;
  switch (line.code) {
    case LogCode.HOT:
      text = `${name} at ${v}% of capacity`;
      break;
    case LogCode.DROPPING:
      // A part can fail while dropping under 1%, held up by what it calls.
      text = v > 0 ? `${name} dropping ${v}% of requests` : `${name} failing, stalled by its calls`;
      break;
    case LogCode.RECOVERED:
      text = `${name} healthy again`;
      break;
    case LogCode.LOAD_JUMP:
      text = `Load on ${name} up ${v}% in a second`;
      break;
    case LogCode.SERVED_FELL:
      text = `${name} serving ${v}% less with the same load`;
      break;
    case LogCode.SLOW:
      text = `Average latency ${v} ms`;
      break;
    case LogCode.TRAFFIC_JUMP:
      text = `Incoming traffic up ${v}% in a second`;
      break;
    default:
      text = 'Unknown signal';
  }
  return { text, tone: logTone[line.code] ?? 'info' };
}

/** "T+12s", the time of a log line from the start of the run. */
export function logTime(tick: number): string {
  return `T+${tick}s`;
}

/** What a fix move does, in words. */
export function moveText(move: FixMove, design: Design | undefined): string {
  const name = partName(design, move.nodeId);
  switch (move.kind) {
    case MoveKind.REPLICA:
      return `Add a replica to ${name}`;
    case MoveKind.CACHE:
      return `Put a cache in front of ${name}`;
    case MoveKind.LOAD_BALANCER:
      return `Put a load balancer in front of ${name}`;
    case MoveKind.FAILOVER:
      return 'Turn on failover';
    case MoveKind.RETRY_BACKOFF:
      return 'Turn on retry with backoff';
    case MoveKind.CIRCUIT_BREAKER:
      return 'Turn on circuit breakers';
    default:
      return move.id;
  }
}

/** Right, wrong or not tried, for each of the three steps. */
export type Mark = boolean | undefined;

export function dailyMarks(play: DailyPlay | undefined): { where: Mark; why: Mark; fix: Mark } {
  const d = play?.diagnosis;
  return { where: d?.partCorrect, why: d?.causeCorrect, fix: play?.fix?.held };
}

const markSymbol = (m: Mark) => (m === undefined ? '–' : m ? '✓' : '✕');

/** Days in a row, as players say it. */
export function streakText(s: Streak | undefined): string {
  const n = s?.current ?? 0;
  return n === 1 ? '1 day streak' : `${n} day streak`;
}

/**
 * The text a player shares after finishing: the puzzle number, a mark per step,
 * how long the diagnosis took and the streak. Nothing in it gives the answer away.
 */
export function shareText(number: number, play: DailyPlay | undefined, streak: Streak | undefined): string {
  const m = dailyMarks(play);
  const time = play?.diagnosis?.timedOut ? 'out of time' : clock(play?.diagnosis?.elapsedMs ?? 0);
  return [
    `Daily Outage #${number}`,
    `Where ${markSymbol(m.where)}  Why ${markSymbol(m.why)}  Fix ${markSymbol(m.fix)}`,
    `${time} · ${streakText(streak)}`,
  ].join('\n');
}
