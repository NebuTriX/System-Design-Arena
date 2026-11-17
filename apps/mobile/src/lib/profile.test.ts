import { Board } from '@arena/core';
import { describe, expect, it } from 'vitest';

import { BOARDS, boardFromParam, indiaToday, memberWord, requestWord, shortDate, tidyInviteCode } from './profile';

describe('BOARDS', () => {
  it('lists global, clan and friends', () => {
    expect(BOARDS).toEqual([Board.GLOBAL, Board.CLAN, Board.FRIENDS]);
  });
});

describe('boardFromParam', () => {
  it('opens the friends or clan board when asked', () => {
    expect(boardFromParam('friends')).toBe(Board.FRIENDS);
    expect(boardFromParam('clan')).toBe(Board.CLAN);
  });
  it('falls back to the global board', () => {
    expect(boardFromParam(undefined)).toBe(Board.GLOBAL);
    expect(boardFromParam('elsewhere')).toBe(Board.GLOBAL);
  });
});

describe('memberWord', () => {
  it('is singular for one', () => {
    expect(memberWord(1)).toBe('member');
    expect(memberWord(0)).toBe('members');
    expect(memberWord(3)).toBe('members');
  });
});

describe('tidyInviteCode', () => {
  it('upper-cases, drops spaces and keeps eight characters', () => {
    expect(tidyInviteCode(' abcd efgh ')).toBe('ABCDEFGH');
    expect(tidyInviteCode('abcdefghjk')).toBe('ABCDEFGH');
  });
});

describe('shortDate', () => {
  it('writes a timestamp as day, month and year in UTC', () => {
    expect(shortDate({ seconds: BigInt(Date.UTC(2026, 10, 14, 23, 30) / 1000) })).toBe('14 Nov 2026');
  });
  it('is empty when unset', () => {
    expect(shortDate(undefined)).toBe('');
  });
});

describe('indiaToday', () => {
  it('turns over at midnight India time, not UTC', () => {
    expect(indiaToday(Date.UTC(2026, 10, 14, 18, 29))).toBe('2026-11-14');
    expect(indiaToday(Date.UTC(2026, 10, 14, 18, 30))).toBe('2026-11-15');
  });
});

describe('requestWord', () => {
  it('is singular for one', () => {
    expect(requestWord(1)).toBe('request');
    expect(requestWord(2)).toBe('requests');
  });
});
