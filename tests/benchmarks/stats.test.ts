import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import {
  compareReports,
  decodeBenchmarkReport,
  environmentMismatches,
  formatJsonReport,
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
      medianMilliseconds: 5.5,
      p95Milliseconds: 10,
    });

    const twentySamples = Array.from({ length: 20 }, (_, index) => index + 1);
    const twentySummary = summarizeDurations('engine', 'twenty', twentySamples);

    expect(twentySummary.medianMilliseconds).toBe(10.5);
    expect(twentySummary.p95Milliseconds).toBe(19);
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
      cpuModel: 'Test CPU',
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
    expect(table).not.toContain('Warning:');

    const jsonOutput = JSON.parse(formatJsonReport(current, baseline)) as {
      readonly comparisons: readonly unknown[];
      readonly environmentMismatches: readonly string[];
    };

    expect(jsonOutput.comparisons).toEqual(comparisons);
    expect(jsonOutput.environmentMismatches).toEqual([]);
  });

  it('omits speedup factor when current median is zero', () => {
    const baseline: BenchmarkReport = {
      version: 1,
      nodeVersion: 'v24.0.0',
      platform: 'linux',
      architecture: 'x64',
      cpuModel: 'Test CPU',
      results: [
        {
          suite: 'deck',
          name: 'fast op',
          samples: 10,
          minMilliseconds: 1,
          meanMilliseconds: 2,
          medianMilliseconds: 2,
          p95Milliseconds: 3,
        },
      ],
    };

    const current: BenchmarkReport = {
      ...baseline,
      results: [
        {
          suite: 'deck',
          name: 'fast op',
          samples: 10,
          minMilliseconds: 0,
          meanMilliseconds: 0,
          medianMilliseconds: 0,
          p95Milliseconds: 0,
        },
      ],
    };

    expect(compareReports(baseline, current)[0]?.speedup).toBeNull();
    expect(formatReportTable(current, baseline)).not.toContain('0.00x');
  });

  it('warns when comparing reports from different environments', () => {
    const baseline: BenchmarkReport = {
      version: 1,
      nodeVersion: 'v22.0.0',
      platform: 'darwin',
      architecture: 'arm64',
      cpuModel: 'Apple M3',
      results: [
        {
          suite: 'engine',
          name: 'warm solve',
          samples: 10,
          minMilliseconds: 1,
          meanMilliseconds: 2,
          medianMilliseconds: 2,
          p95Milliseconds: 3,
        },
      ],
    };

    const current: BenchmarkReport = {
      ...baseline,
      nodeVersion: 'v24.0.0',
      platform: 'linux',
      architecture: 'x64',
      cpuModel: 'Ryzen 9',
    };

    expect(environmentMismatches(baseline, current)).toEqual([
      'nodeVersion (v22.0.0 vs v24.0.0)',
      'platform (darwin vs linux)',
      'architecture (arm64 vs x64)',
      'cpuModel (Apple M3 vs Ryzen 9)',
    ]);

    const table = formatReportTable(current, baseline);

    expect(table).toContain('Warning: baseline environment differs:');
    expect(table).toContain('cpuModel (Apple M3 vs Ryzen 9)');
  });

  it.effect('rejects baseline reports with invalid durations, zero samples or duplicate rows', () =>
    Effect.gen(function* () {
      const validRow = {
        suite: 'engine',
        name: 'warm solve',
        samples: 10,
        minMilliseconds: 1,
        meanMilliseconds: 2,
        medianMilliseconds: 2,
        p95Milliseconds: 3,
      };

      const base = {
        version: 1,
        nodeVersion: 'v24.0.0',
        platform: 'linux',
        architecture: 'x64',
        cpuModel: 'Test CPU',
      };

      const invalidCases = [
        { ...base, results: [{ ...validRow, samples: 0 }] },
        { ...base, results: [{ ...validRow, minMilliseconds: -0.1 }] },
        { ...base, results: [{ ...validRow, minMilliseconds: 2.5, medianMilliseconds: 2 }] },
        { ...base, results: [{ ...validRow, medianMilliseconds: 4, p95Milliseconds: 3 }] },
        { ...base, results: [validRow, { ...validRow, medianMilliseconds: 2.5 }] },
      ];

      for (const candidate of invalidCases) {
        const result = yield* Effect.result(decodeBenchmarkReport(candidate));

        expect(result._tag).toBe('Failure');
      }

      const tenthSamples = Array.from({ length: 10 }, () => 0.1);
      const tenthRow = summarizeDurations('core', 'tenth', tenthSamples);
      const decoded = yield* decodeBenchmarkReport({ ...base, results: [tenthRow] });

      expect(decoded.results[0]?.meanMilliseconds).toBeGreaterThanOrEqual(tenthRow.minMilliseconds);
    }),
  );
});
