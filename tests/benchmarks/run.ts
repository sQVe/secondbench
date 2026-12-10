import { cpus } from 'node:os';
import { arch, argv, platform, version } from 'node:process';

import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { Console, Effect, FileSystem } from 'effect';

import { parseCliOptions } from './cli.ts';
import type { CliOptions } from './cli.ts';
import { decodeBenchmarkReport, formatJsonReport, formatReportTable } from './stats.ts';
import type { BenchmarkReport, BenchmarkResult } from './stats.ts';
import { allBenchmarks, runBenchmarkCase } from './suites.ts';
import type { BenchmarkCase } from './suites.ts';

const matchesOptions = (benchmark: BenchmarkCase, options: CliOptions): boolean => {
  if (options.suites !== undefined && !options.suites.has(benchmark.suite)) {
    return false;
  }

  if (options.filter === undefined) {
    return true;
  }

  const haystack = `${benchmark.suite} ${benchmark.name}`.toLowerCase();

  return haystack.includes(options.filter);
};

const loadBaselineReport = Effect.fn('Benchmarks.loadBaseline')(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const rawText = yield* fileSystem.readFileString(filePath);
  const parsed: unknown = JSON.parse(rawText);

  return yield* decodeBenchmarkReport(parsed);
});

const run = Effect.gen(function* () {
  const benchmarks = allBenchmarks();
  const knownSuites = new Set(benchmarks.map((item) => item.suite));
  const options = parseCliOptions(argv.slice(2), knownSuites);
  const selected = benchmarks.filter((item) => matchesOptions(item, options));

  if (selected.length === 0) {
    throw new Error('No benchmarks matched the given --suite / --filter options.');
  }

  const baseline =
    options.comparePath === undefined ? undefined : yield* loadBaselineReport(options.comparePath);

  const results: BenchmarkResult[] = [];

  for (const benchmark of selected) {
    const result = yield* runBenchmarkCase(benchmark);

    results.push(result);
  }

  const report: BenchmarkReport = {
    version: 1,
    nodeVersion: version,
    platform,
    architecture: arch,
    cpuModel: cpus()[0]?.model ?? 'unknown',
    results,
  };

  if (options.json) {
    yield* Console.log(formatJsonReport(report, baseline));
  } else {
    yield* Console.log(formatReportTable(report, baseline));
  }

  if (options.savePath !== undefined) {
    const fileSystem = yield* FileSystem.FileSystem;
    const savedJson = `${JSON.stringify(report, null, 2)}\n`;

    yield* fileSystem.writeFileString(options.savePath, savedJson);
  }
});

NodeRuntime.runMain(run.pipe(Effect.provide(NodeServices.layer)));
