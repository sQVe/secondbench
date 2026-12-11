export interface CliOptions {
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

const addSuites = (suites: Set<string>, value: string, knownSuites: ReadonlySet<string>): void => {
  const parts = value.split(',');

  for (const part of parts) {
    const trimmed = part.trim();

    if (trimmed === '') {
      throw new Error('Flag --suite does not allow empty suite names.');
    }

    if (!knownSuites.has(trimmed)) {
      const allowed = [...knownSuites].join(', ');

      throw new Error(`Unknown benchmark suite "${trimmed}". Expected one of: ${allowed}.`);
    }

    suites.add(trimmed);
  }
};

export const parseCliOptions = (
  argumentsList: readonly string[],
  knownSuites: ReadonlySet<string>,
): CliOptions => {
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
      addSuites(suites, requireArgumentValue(argumentsList, index, '--suite'), knownSuites);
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
