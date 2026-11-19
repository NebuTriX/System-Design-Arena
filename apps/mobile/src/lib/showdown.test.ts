import {
  EntrySchema,
  GetShowdownResponseSchema,
  HackOutcome,
  HackPointsSchema,
  HackSchema,
  ShowdownPhase,
  SubmissionStatus,
  type Entry,
} from '@arena/core';
import { create, type MessageInitShape } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';

import { entryScore, entryStatus, hackBlocked, hackPointsFor, needsPolling, phaseBadge, startText } from './showdown';

const held = (over: Omit<MessageInitShape<typeof EntrySchema>, '$typeName'> = {}): Entry =>
  create(EntrySchema, {
    id: 'e1',
    status: SubmissionStatus.SCORED,
    player: { playerId: 'rival' },
    result: { summary: { score: 812 } },
    ...over,
  });

describe('entryStatus and entryScore', () => {
  it('says a scoring entry is scoring and has no score yet', () => {
    const e = held({ status: SubmissionStatus.QUEUED });
    expect(entryStatus(e)).toEqual({ text: 'Scoring…', tone: 'muted' });
    expect(entryScore(e)).toBeUndefined();
  });
  it('marks a design that held', () => {
    expect(entryStatus(held())).toEqual({ text: '✓ Held', tone: 'ok' });
    expect(entryScore(held())).toBe(812);
  });
  it('counts the hacked run once a hack landed', () => {
    const e = held({ hackedBy: 'h1', hackedScore: 340 });
    expect(entryStatus(e).text).toBe('⚡ Hacked: now 340');
    expect(entryScore(e)).toBe(340);
  });
  it('says where a design fell', () => {
    const e = held({ result: { summary: { score: 300 }, failure: { tick: 42 } } });
    expect(entryStatus(e)).toEqual({ text: '▼ Fell at tick 42', tone: 'warn' });
  });
  it('shows the error for a run that failed', () => {
    expect(entryStatus(held({ status: SubmissionStatus.FAILED, error: 'boom' })).tone).toBe('fail');
  });
});

describe('hackBlocked', () => {
  const data = create(GetShowdownResponseSchema, { entries: [held({ id: 'mine', player: { playerId: 'me' } })] });
  it('allows a hack on a rival design that held during hacking', () => {
    expect(hackBlocked(held(), data, ShowdownPhase.HACK, 'me')).toBeUndefined();
  });
  it('gives the web app’s reasons in its order', () => {
    expect(hackBlocked(held({ player: { playerId: 'me' } }), data, ShowdownPhase.HACK, 'me')).toBe('This is your own design.');
    expect(hackBlocked(held(), data, ShowdownPhase.BUILD, 'me')).toBe('Hacks open in the hacking phase.');
    expect(hackBlocked(held(), create(GetShowdownResponseSchema, {}), ShowdownPhase.HACK, 'me')).toMatch(/scored design/);
    expect(hackBlocked(held({ hackedBy: 'x' }), data, ShowdownPhase.HACK, 'me')).toMatch(/already hacked/);
    expect(hackBlocked(held({ result: { failure: { tick: 3 } } }), data, ShowdownPhase.HACK, 'me')).toMatch(/already fell/);
  });
});

describe('hackPointsFor and needsPolling', () => {
  const points = create(HackPointsSchema, { landed: 100, missed: -25 });
  it('pays landed and charges missed hacks only', () => {
    expect(hackPointsFor(create(HackSchema, { outcome: HackOutcome.LANDED }), points)).toBe(100);
    expect(hackPointsFor(create(HackSchema, { outcome: HackOutcome.MISSED }), points)).toBe(-25);
    expect(hackPointsFor(create(HackSchema, { outcome: HackOutcome.BEATEN }), points)).toBe(0);
  });
  it('polls while an entry scores or a hack runs', () => {
    expect(needsPolling(undefined)).toBe(false);
    expect(needsPolling(create(GetShowdownResponseSchema, { entries: [held()] }))).toBe(false);
    expect(needsPolling(create(GetShowdownResponseSchema, { entries: [held({ status: SubmissionStatus.SIMULATING })] }))).toBe(true);
    expect(needsPolling(create(GetShowdownResponseSchema, { hacks: [{ outcome: HackOutcome.PENDING }] }))).toBe(true);
  });
});

describe('phaseBadge and startText', () => {
  it('pairs every phase colour with a symbol', () => {
    for (const p of [ShowdownPhase.UPCOMING, ShowdownPhase.BUILD, ShowdownPhase.HACK, ShowdownPhase.FINISHED]) {
      expect(phaseBadge(p).symbol).not.toBe('');
    }
  });
  it('shows the start in India time', () => {
    // 2026-11-22 14:30 UTC is 20:00 in India.
    expect(startText({ seconds: BigInt(Date.UTC(2026, 10, 22, 14, 30) / 1000) })).toBe('Sunday 22 Nov, 20:00 India time');
    expect(startText(undefined)).toBe('');
  });
});
