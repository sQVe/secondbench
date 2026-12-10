import { arch, argv, platform, version } from 'node:process';

import { NodeRuntime, NodeServices } from '@effect/platform-node';
import { Console, Effect, FileSystem } from 'effect';

import { decodeBenchmarkReport, formatReportTable } from './stats.ts';
import type { BenchmarkReport, BenchmarkResult } from './stats.ts';
import { allBenchmarks, runBenchmarkCase } from './suites.ts';
import type { BenchmarkCase } from './suites.ts';

interface CliOptions {
  readonly suites: ReadonlySet<string> | undefined;
  readonly filter: string | undefined;
  readonly json: boolean;
  readonly savePath: string | undefined;
  readonly comparePath: string | undefined;
}

const requireArgumentValue = (
  argumentsList: readonly string[],
  index: number,
  flag: string,
): string => {
  const value = argumentsList[index + 1];

  if (value === undefined || value.startsWith('--')) {
    throw new Error(`Flag ${flag} requires a value.`);
  }

  return value;
};

const addSuites = (suites: Set<string>, value: string): void => {
  for (const part of value.split(',')) {
    const trimmed = part.trim();

    if (trimmed !== '') {
      suites.add(trimmed);
    }
  }
};

const parseCliOptions = (argumentsList: readonly string[]): CliOptions => {
  const suites = new Set<string>();
  let filter: string | undefined;
  let json = false;
  let savePath: string | undefined;
  let comparePath: string | undefined;

  for (let index = 0; index < argumentsList.length; index += 1) {
    const token = argumentsList[index];

    if (token === '--') {
      continue;
    }

    if (token === '--json') {
      json = true;
    } else if (token === '--suite') {
      addSuites(suites, requireArgumentValue(argumentsList, index, '--suite'));
      index += 1;
    } else if (token === '--filter') {
      filter = requireArgumentValue(argumentsList, index, '--filter').toLowerCase();
      index += 1;
    } else if (token === '--save') {
      savePath = requireArgumentValue(argumentsList, index, '--save');
      index += 1;
    } else if (token === '--compare') {
      comparePath = requireArgumentValue(argumentsList, index, '--compare');
      index += 1;
    } else {
      throw new Error(`Unknown benchmark option: ${token}`);
    }
  }

  return {
    suites: suites.size === 0 ? undefined : suites,
    filter,
    json,
    savePath,
    comparePath,
  };
};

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
  const options = parseCliOptions(argv.slice(2));
  const selected = allBenchmarks().filter((item) => matchesOptions(item, options));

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
    results,
  };

  const formattedJson = `${JSON.stringify(report, null, 2)}\n`;

  if (options.savePath !== undefined) {
    const fileSystem = yield* FileSystem.FileSystem;

    yield* fileSystem.writeFileString(options.savePath, formattedJson);
  }

  if (options.json) {
    yield* Console.log(formattedJson.trimEnd());
  } else {
    yield* Console.log(formatReportTable(report, baseline));
  }
});

NodeRuntime.runMain(run.pipe(Effect.provide(NodeServices.layer)));
