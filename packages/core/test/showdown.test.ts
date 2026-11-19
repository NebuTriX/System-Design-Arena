import { create, toJsonString } from '@bufbuild/protobuf';
import { timestampFromMs } from '@bufbuild/protobuf/wkt';
import { describe, expect, it } from 'vitest';

import {
  ShowdownEventSchema,
  ShowdownEvent_Kind,
  ShowdownPhase,
  WeeklyShowdownSchema,
  countdownText,
  liveUrl,
  nextChange,
  parseShowdownEvent,
  phaseAt,
  pointsText,
  reconnectDelay,
  scenarioScoreText,
} from '../src';

const start = Date.UTC(2026, 10, 22, 14, 30);
const min = 60_000;
const sd = create(WeeklyShowdownSchema, {
  id: '2026-11-22',
  starts: timestampFromMs(start),
  hackStarts: timestampFromMs(start + 45 * min),
  ends: timestampFromMs(start + 60 * min),
});

describe('showdown timing', () => {
  it('reads the phase from the times', () => {
    expect(phaseAt(sd, start - 1)).toBe(ShowdownPhase.UPCOMING);
    expect(phaseAt(sd, start)).toBe(ShowdownPhase.BUILD);
    expect(phaseAt(sd, start + 45 * min)).toBe(ShowdownPhase.HACK);
    expect(phaseAt(sd, start + 60 * min)).toBe(ShowdownPhase.FINISHED);
  });

  it('counts down to the next change', () => {
    expect(nextChange(sd, start - min)).toEqual({ at: start, label: 'Starts in' });
    expect(nextChange(sd, start + min)?.label).toBe('Hacking opens in');
    expect(nextChange(sd, start + 50 * min)?.at).toBe(start + 60 * min);
    expect(nextChange(sd, start + 61 * min)).toBeUndefined();
  });

  it('writes countdowns', () => {
    expect(countdownText(65_000)).toBe('1:05');
    expect(countdownText(3 * 3600_000 + 5 * min + 9000)).toBe('3:05:09');
    expect(countdownText(2 * 86400_000 + 4 * 3600_000)).toBe('2d 4h');
    expect(countdownText(-5)).toBe('0:00');
    expect(countdownText(400)).toBe('0:01');
  });
});

describe('showdown words', () => {
  it('writes scores and points', () => {
    expect(scenarioScoreText(-1)).toBe('–');
    expect(scenarioScoreText(812)).toBe('812');
    expect(pointsText(100)).toBe('+100');
    expect(pointsText(-25)).toBe('−25');
    expect(pointsText(0)).toBe('0');
  });
});

describe('live socket', () => {
  it('builds the socket URL', () => {
    expect(liveUrl('http://localhost:8080', '2026-11-22')).toBe('ws://localhost:8080/live/showdown/2026-11-22');
    expect(liveUrl('https://api.example.com/', 'x')).toBe('wss://api.example.com/live/showdown/x');
  });

  it('reads events and ignores junk', () => {
    const ev = create(ShowdownEventSchema, { kind: ShowdownEvent_Kind.HACKED, showdownId: '2026-11-22', scenario: 1 });
    expect(parseShowdownEvent(toJsonString(ShowdownEventSchema, ev))?.kind).toBe(ShowdownEvent_Kind.HACKED);
    expect(parseShowdownEvent('not json')).toBeUndefined();
  });

  it('backs off reconnects', () => {
    expect([0, 1, 2, 10].map(reconnectDelay)).toEqual([1000, 2000, 4000, 30_000]);
  });
});
