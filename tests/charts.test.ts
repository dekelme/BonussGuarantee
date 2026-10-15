import { describe, it, expect } from 'vitest';
import { runoffScale, runoffPoints } from '../shared/charts';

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
    expect(runoffPoints(data, 'principal')).not.toEqual(runoffPoints(data, 'exposure'));
    expect(runoffPoints(data, 'exposure')[0]).toEqual({ x: 50, y: 30 });
  });
  it('keeps equal amounts at equal coordinates and never creates fictitious indexation', () => {
    const data = [{ label: 'Q1', principal: 100000, exposure: 100000 }];
    expect(runoffPoints(data, 'principal')).toEqual(runoffPoints(data, 'exposure'));
    expect(runoffPoints([], 'principal')).toEqual([]);
    expect(runoffPoints([{ label: 'Q1', principal: 0, exposure: 0 }], 'exposure')).toEqual([
      { x: 50, y: 125 },
    ]);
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
