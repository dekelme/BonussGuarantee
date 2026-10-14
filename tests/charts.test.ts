import { describe, it, expect } from 'vitest';
import { runoffScale } from '../shared/charts';

describe('Principal and indexed exposure chart', () => {
  it('uses the same scale so proportional indexation remains visible', () => {
    const data = [
      { label: 'Q1', principal: 100000, exposure: 120000 },
      { label: 'Q2', principal: 50000, exposure: 60000 },
    ];
    const { max, identical } = runoffScale(data);
    expect(max).toBe(120000);
    expect(identical).toBe(false);
    expect(data.map((d) => d.principal / max)).not.toEqual(data.map((d) => d.exposure / max));
  });
  it('recognizes identical forecasts without inventing an indexation difference', () => {
    expect(runoffScale([{ label: 'Q1', principal: 100000, exposure: 100000 }])).toEqual({
      max: 100000,
      identical: true,
    });
    expect(runoffScale([])).toEqual({ max: 0, identical: false });
    expect(runoffScale([{ label: 'Q1', principal: 0, exposure: 0 }])).toEqual({
      max: 0,
      identical: true,
    });
  });
});
