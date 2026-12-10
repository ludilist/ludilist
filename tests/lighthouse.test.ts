import { describe, expect, it } from 'vitest';
import { belowThreshold, medianScores } from '../scripts/lib/lighthouse';

const run = (performance: number) => ({ performance, accessibility: 100, 'best-practices': 100, seo: 100 });

describe('medianScores', () => {
  it('takes the median of each category across runs', () => {
    expect(medianScores([run(100), run(90), run(95)])).toEqual(run(95));
  });

  it('ignores a single slow run, the usual CI noise', () => {
    expect(belowThreshold(medianScores([run(78), run(99), run(100)]))).toEqual([]);
  });

  it('still fails when most runs are slow, so a real regression stays visible', () => {
    expect(belowThreshold(medianScores([run(80), run(100), run(85)]))).toEqual([['performance', 85]]);
  });
});
