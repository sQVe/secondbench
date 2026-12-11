import { Schema } from 'effect';

export interface BenchmarkComparison {
  readonly suite: string;
  readonly name: string;
  readonly baselineMedianMilliseconds: number;
  readonly currentMedianMilliseconds: number;
  readonly deltaPercent: number;
  readonly speedup: number | null;
}

const positiveSampleCount = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));
const nonNegativeMilliseconds = Schema.Finite.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

const isOrderedSummary = (item: {
  readonly minMilliseconds: number;
  readonly medianMilliseconds: number;
  readonly p95Milliseconds: number;
}): boolean =>
  item.minMilliseconds <= item.medianMilliseconds &&
  item.medianMilliseconds <= item.p95Milliseconds;

const orderedSummary = Schema.makeFilter(isOrderedSummary, {
  message: 'Benchmark result summary metrics must satisfy min <= median <= p95.',
});

const benchmarkResultSchema = Schema.Struct({
  suite: Schema.String,
  name: Schema.String,
  samples: positiveSampleCount,
  minMilliseconds: nonNegativeMilliseconds,
  meanMilliseconds: nonNegativeMilliseconds,
  medianMilliseconds: nonNegativeMilliseconds,
  p95Milliseconds: nonNegativeMilliseconds,
}).pipe(Schema.check(orderedSummary));

export type BenchmarkResult = typeof benchmarkResultSchema.Type;

const resultKey = (suite: string, name: string): string => `${suite}\0${name}`;

const hasUniqueResults = (results: readonly BenchmarkResult[]): boolean => {
  const seen = new Set<string>();

  for (const item of results) {
    const key = resultKey(item.suite, item.name);

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
  }

  return true;
};

const uniqueResults = Schema.makeFilter(hasUniqueResults, {
  message: 'Benchmark report contains duplicate suite and name entries.',
});

const benchmarkResultsSchema = Schema.Array(benchmarkResultSchema).pipe(
  Schema.check(uniqueResults),
);

const benchmarkReportSchema = Schema.Struct({
  version: Schema.Literal(1),
  nodeVersion: Schema.String,
  platform: Schema.String,
  architecture: Schema.String,
  cpuModel: Schema.String,
  results: benchmarkResultsSchema,
});

export type BenchmarkReport = typeof benchmarkReportSchema.Type;

const highFraction = 0.95;
const midpointDivisor = 2;
const shownDigits = 3;
const percentScale = 100;
const nanosecondsPerMillisecond = 1e6;

const nearestRankPercentile = (sorted: readonly number[], fraction: number): number => {
  const rank = Math.ceil(sorted.length * fraction) - 1;
  const index = Math.max(0, Math.min(sorted.length - 1, rank));

  return sorted[index] ?? Number.NaN;
};

const computeMedian = (sorted: readonly number[]): number => {
  const middle = Math.floor(sorted.length / midpointDivisor);

  if (sorted.length % midpointDivisor === 1) {
    return sorted[middle] ?? Number.NaN;
  }

  const lower = sorted[middle - 1] ?? Number.NaN;
  const upper = sorted[middle] ?? Number.NaN;

  return (lower + upper) / midpointDivisor;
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
  const minimum = sorted[0] ?? Number.NaN;
  const maximum = sorted.at(-1) ?? Number.NaN;
  const mean = Math.max(minimum, Math.min(maximum, total / sorted.length));

  return {
    suite,
    name,
    samples: sorted.length,
    minMilliseconds: minimum,
    meanMilliseconds: mean,
    medianMilliseconds: computeMedian(sorted),
    p95Milliseconds: nearestRankPercentile(sorted, highFraction),
  };
};

export const environmentMismatches = (
  baseline: BenchmarkReport,
  current: BenchmarkReport,
): readonly string[] => {
  const mismatches: string[] = [];

  if (baseline.nodeVersion !== current.nodeVersion) {
    mismatches.push(`nodeVersion (${baseline.nodeVersion} vs ${current.nodeVersion})`);
  }

  if (baseline.platform !== current.platform) {
    mismatches.push(`platform (${baseline.platform} vs ${current.platform})`);
  }

  if (baseline.architecture !== current.architecture) {
    mismatches.push(`architecture (${baseline.architecture} vs ${current.architecture})`);
  }

  if (baseline.cpuModel !== current.cpuModel) {
    mismatches.push(`cpuModel (${baseline.cpuModel} vs ${current.cpuModel})`);
  }

  return mismatches;
};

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
        item.medianMilliseconds > 0 ? previous.medianMilliseconds / item.medianMilliseconds : null;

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

  if (comparison.speedup === null) {
    return percent;
  }

  return `${percent} (${comparison.speedup.toFixed(2)}x)`;
};

export const formatJsonReport = (report: BenchmarkReport, baseline?: BenchmarkReport): string => {
  if (baseline === undefined) {
    return JSON.stringify(report, null, 2);
  }

  const payload = {
    ...report,
    comparisons: compareReports(baseline, report),
    environmentMismatches: environmentMismatches(baseline, report),
  };

  return JSON.stringify(payload, null, 2);
};

export const formatReportTable = (report: BenchmarkReport, baseline?: BenchmarkReport): string => {
  const comparisonsByKey = new Map<string, BenchmarkComparison>();
  const mismatches = baseline === undefined ? [] : environmentMismatches(baseline, report);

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
  const lines: string[] = [];

  if (mismatches.length > 0) {
    lines.push(`Warning: baseline environment differs: ${mismatches.join(', ')}`);
  }

  lines.push(formatRow(headers), divider, ...rows.map(formatRow));

  return lines.join('\n');
};

export const decodeBenchmarkReport = Schema.decodeUnknownEffect(benchmarkReportSchema);
