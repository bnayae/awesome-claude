import { describe, expect, it } from 'vitest';
import { estimateCost } from './price.js';

describe('estimateCost', () => {
  it('is undefined for an unknown model', () => {
    expect(estimateCost('gpt-9', 1_000_000)).toBeUndefined();
    expect(estimateCost(undefined, 1_000_000)).toBeUndefined();
  });
  it('is undefined without tokens', () => {
    expect(estimateCost('claude-opus-5-5', undefined)).toBeUndefined();
  });
  it('is positive for each known family', () => {
    for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) {
      expect(estimateCost(model, 1_000_000)).toBeGreaterThan(0);
    }
  });
  it('orders opus above sonnet above haiku', () => {
    const cost = (m: string): number => estimateCost(m, 1_000_000) ?? 0;
    expect(cost('claude-opus-5-5')).toBeGreaterThan(cost('claude-sonnet-5-5'));
    expect(cost('claude-sonnet-5-5')).toBeGreaterThan(cost('claude-haiku-5-5'));
  });
  it('pins the blended rate: sonnet 5.5 is (3*2+10)/4 = $4 per 1M tokens', () => {
    expect(estimateCost('claude-sonnet-5-5', 1_000_000)).toBeCloseTo(4, 10);
  });
  it('prices model versions separately', () => {
    expect(estimateCost('claude-opus-5-5', 1_000_000)).toBeCloseTo(8, 10);
    expect(estimateCost('claude-opus-4-8', 1_000_000)).toBeCloseTo(10, 10);
    expect(estimateCost('claude-haiku-4-5', 1_000_000)).toBeCloseTo(2, 10);
  });
});
