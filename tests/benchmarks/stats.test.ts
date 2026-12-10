import { describe, expect, it } from '@effect/vitest';

import {
  compareReports,
  formatReportTable,
  nanosecondsToMilliseconds,
  summarizeDurations,
} from './stats.ts';
import type { BenchmarkReport } from './stats.ts';

describe('benchmark statistics', () => {
  it('computes min, mean, median and p95 from unsorted durations', () => {
    const durations = [9, 1, 5, 3, 7, 2, 8, 4, 6, 10];
    const summary = summarizeDurations('engine', 'warm solve', durations);

    expect(summary).toEqual({
      suite: 'engine',
      name: 'warm solve',
      samples: 10,
      minMilliseconds: 1,
      meanMilliseconds: 5.5,
      medianMilliseconds: 6,
      p95Milliseconds: 10,
    });
  });

  it('rejects an empty sample list', () => {
    expect(() => summarizeDurations('engine', 'empty', [])).toThrow(/no samples/i);
  });

  it('converts nanoseconds to milliseconds', () => {
    expect(nanosecondsToMilliseconds(2_500_000n)).toBe(2.5);
  });

  it('compares matching benchmarks against a baseline report', () => {
    const baseline: BenchmarkReport = {
      version: 1,
      nodeVersion: 'v24.0.0',
      platform: 'linux',
      architecture: 'x64',
      results: [
        {
          suite: 'engine',
          name: 'warm solve',
          samples: 20,
          minMilliseconds: 8,
          meanMilliseconds: 10,
          medianMilliseconds: 10,
          p95Milliseconds: 12,
        },
      ],
    };

    const current: BenchmarkReport = {
      ...baseline,
      results: [
        {
          suite: 'engine',
          name: 'warm solve',
          samples: 20,
          minMilliseconds: 3.5,
          meanMilliseconds: 4,
          medianMilliseconds: 4,
          p95Milliseconds: 5,
        },
      ],
    };

    const comparisons = compareReports(baseline, current);

    expect(comparisons).toEqual([
      {
        suite: 'engine',
        name: 'warm solve',
        baselineMedianMilliseconds: 10,
        currentMedianMilliseconds: 4,
        deltaPercent: -60,
        speedup: 2.5,
      },
    ]);

    const table = formatReportTable(current, baseline);

    expect(table).toContain('vs baseline');
    expect(table).toContain('-60.0% (2.50x)');
  });
});
