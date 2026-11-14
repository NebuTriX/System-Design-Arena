import { describe, expect, it } from 'vitest';
import { TrafficShape } from '../src/gen/arena/v1/sim_pb';
import { clock, trafficCurve } from '../src/labels';

describe('clock', () => {
  it('shows minutes and seconds, rounding up and never below zero', () => {
    expect(clock(600_000)).toBe('10:00');
    expect(clock(61_001)).toBe('1:02');
    expect(clock(9_000)).toBe('0:09');
    expect(clock(-5)).toBe('0:00');
  });
});

const base = { ticks: 60, baseRps: 100, peakRps: 700 };

describe('trafficCurve', () => {
  it('ramps from base to peak, also when the shape is unspecified', () => {
    for (const shape of [TrafficShape.RAMP, TrafficShape.UNSPECIFIED]) {
      const c = trafficCurve({ ...base, shape });
      expect(c).toHaveLength(60);
      expect(c[0]).toBeCloseTo(100 / 700);
      expect(c[59]).toBeCloseTo(1);
    }
  });

  it('peaks a wave in the middle', () => {
    const c = trafficCurve({ ...base, shape: TrafficShape.WAVE });
    expect(c[0]).toBeCloseTo(c[59]!);
    expect(Math.max(...c)).toBeGreaterThan(0.97);
    expect(c.indexOf(Math.max(...c))).toBeGreaterThanOrEqual(29);
  });

  it('holds a burst at the peak from a third of the way in', () => {
    const c = trafficCurve({ ...base, shape: TrafficShape.BURST });
    expect(c[19]).toBeCloseTo(100 / 700);
    expect(c[20]).toBe(1);
    expect(c[29]).toBe(1);
    expect(c[35]!).toBeLessThan(1);
    expect(c[45]).toBeCloseTo(100 / 700);
  });

  it('holds a plateau from a quarter of the way in', () => {
    const c = trafficCurve({ ...base, shape: TrafficShape.PLATEAU });
    expect(c[14]!).toBeLessThan(1);
    expect(c.slice(15).every((v) => v === 1)).toBe(true);
  });
});
