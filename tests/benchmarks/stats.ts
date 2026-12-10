import { Schema } from 'effect';

export interface BenchmarkComparison {
  readonly suite: string;
  readonly name: string;
  readonly baselineMedianMilliseconds: number;
  readonly currentMedianMilliseconds: number;
  readonly deltaPercent: number;
  readonly speedup: number;
}

const benchmarkResultSchema = Schema.Struct({
  suite: Schema.String,
  name: Schema.String,
  samples: Schema.Int,
  minMilliseconds: Schema.Finite,
  meanMilliseconds: Schema.Finite,
  medianMilliseconds: Schema.Finite,
  p95Milliseconds: Schema.Finite,
});

export type BenchmarkResult = typeof benchmarkResultSchema.Type;

const benchmarkReportSchema = Schema.Struct({
  version: Schema.Literal(1),
  nodeVersion: Schema.String,
  platform: Schema.String,
  architecture: Schema.String,
  results: Schema.Array(benchmarkResultSchema),
});

export type BenchmarkReport = typeof benchmarkReportSchema.Type;

const medianFraction = 0.5;
const highFraction = 0.95;
const shownDigits = 3;
const percentScale = 100;
const nanosecondsPerMillisecond = 1e6;

const percentile = (sorted: readonly number[], fraction: number): number => {
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * fraction));

  return sorted[index] ?? Number.NaN;
};

export const nanosecondsToMilliseconds = (nanoseconds: bigint): number =>
  Number(nanoseconds) / nanosecondsPerMillisecond;

export const summarizeDurations = (
  suite: string,
  name: string,
  durationsMilliseconds: readonly number[],
): BenchmarkResult => {
  if (durationsMilliseconds.length === 0) {
    throw new Error(`Benchmark "${suite}/${name}" recorded no samples.`);
  }

  const sorted = durationsMilliseconds.toSorted((left, right) => left - right);
  const total = sorted.reduce((sum, value) => sum + value, 0);

  return {
    suite,
    name,
    samples: sorted.length,
    minMilliseconds: sorted[0] ?? Number.NaN,
    meanMilliseconds: total / sorted.length,
    medianMilliseconds: percentile(sorted, medianFraction),
    p95Milliseconds: percentile(sorted, highFraction),
  };
};

const resultKey = (suite: string, name: string): string => `${suite}\0${name}`;

export const compareReports = (
  baseline: BenchmarkReport,
  current: BenchmarkReport,
): readonly BenchmarkComparison[] => {
  const baselineByKey = new Map<string, BenchmarkResult>();

  for (const item of baseline.results) {
    baselineByKey.set(resultKey(item.suite, item.name), item);
  }

  const comparisons: BenchmarkComparison[] = [];

  for (const item of current.results) {
    const previous = baselineByKey.get(resultKey(item.suite, item.name));

    if (previous !== undefined && previous.medianMilliseconds > 0) {
      const ratio = item.medianMilliseconds / previous.medianMilliseconds;
      const deltaPercent = (ratio - 1) * percentScale;

      const speedup =
        item.medianMilliseconds > 0 ? previous.medianMilliseconds / item.medianMilliseconds : 0;

      comparisons.push({
        suite: item.suite,
        name: item.name,
        baselineMedianMilliseconds: previous.medianMilliseconds,
        currentMedianMilliseconds: item.medianMilliseconds,
        deltaPercent,
        speedup,
      });
    }
  }

  return comparisons;
};

const formatMilliseconds = (value: number): string => `${value.toFixed(shownDigits)} ms`;

const formatDelta = (comparison: BenchmarkComparison | undefined): string => {
  if (comparison === undefined) {
    return '-';
  }

  const sign = comparison.deltaPercent >= 0 ? '+' : '';
  const percent = `${sign}${comparison.deltaPercent.toFixed(1)}%`;
  const factor = `${comparison.speedup.toFixed(2)}x`;

  return `${percent} (${factor})`;
};

export const formatReportTable = (report: BenchmarkReport, baseline?: BenchmarkReport): string => {
  const comparisonsByKey = new Map<string, BenchmarkComparison>();

  if (baseline !== undefined) {
    for (const entry of compareReports(baseline, report)) {
      comparisonsByKey.set(resultKey(entry.suite, entry.name), entry);
    }
  }

  const headers = [
    'Suite',
    'Benchmark',
    'Samples',
    'p50',
    'p95',
    'min',
    'mean',
    ...(baseline === undefined ? [] : ['vs baseline']),
  ];

  const rows: readonly (readonly string[])[] = report.results.map((item) => {
    const baseRow = [
      item.suite,
      item.name,
      String(item.samples),
      formatMilliseconds(item.medianMilliseconds),
      formatMilliseconds(item.p95Milliseconds),
      formatMilliseconds(item.minMilliseconds),
      formatMilliseconds(item.meanMilliseconds),
    ];

    if (baseline === undefined) {
      return baseRow;
    }

    const comparison = comparisonsByKey.get(resultKey(item.suite, item.name));

    return [...baseRow, formatDelta(comparison)];
  });

  const widths = headers.map((header, column) => {
    const cellWidths = rows.map((row) => (row[column] ?? '').length);

    return Math.max(header.length, ...cellWidths);
  });

  const formatRow = (cells: readonly string[]): string =>
    cells
      .map((cell, column) => {
        const width = widths[column] ?? 0;
        const isNumeric = column >= 2;

        return isNumeric ? cell.padStart(width) : cell.padEnd(width);
      })
      .join('  ');

  const divider = widths.map((width) => '-'.repeat(width)).join('  ');
  const lines = [formatRow(headers), divider, ...rows.map(formatRow)];

  return lines.join('\n');
};

export const decodeBenchmarkReport = Schema.decodeUnknownEffect(benchmarkReportSchema);
