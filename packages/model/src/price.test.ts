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
});
