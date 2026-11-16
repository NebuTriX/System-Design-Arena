import { describe, expect, it } from 'vitest';

import { indiaToday, requestWord, shortDate } from './profile';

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
