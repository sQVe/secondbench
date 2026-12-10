import { describe, expect, it } from '@effect/vitest';

import { parseCliOptions } from './cli.ts';

const knownSuites = new Set(['core', 'deck', 'engine', 'server']);

describe('benchmark CLI options', () => {
  it('parses suites, filter, json, save and compare flags', () => {
    const options = parseCliOptions(
      [
        '--',
        '--suite',
        'core,engine',
        '--filter',
        'Alter',
        '--json',
        '--save',
        'a.json',
        '--compare',
        'b.json',
      ],
      knownSuites,
    );

    expect(options).toEqual({
      suites: new Set(['core', 'engine']),
      filter: 'alter',
      json: true,
      savePath: 'a.json',
      comparePath: 'b.json',
    });
  });

  it('rejects empty suite names and unknown suites', () => {
    expect(() => parseCliOptions(['--suite', ''], knownSuites)).toThrow(/empty suite/i);
    expect(() => parseCliOptions(['--suite', 'core,'], knownSuites)).toThrow(/empty suite/i);

    expect(() => parseCliOptions(['--suite', 'core,engnie'], knownSuites)).toThrow(
      /unknown benchmark suite "engnie"/i,
    );
  });

  it('rejects unknown flags and missing flag values', () => {
    expect(() => parseCliOptions(['--bogus'], knownSuites)).toThrow(/unknown benchmark option/i);
    expect(() => parseCliOptions(['--save'], knownSuites)).toThrow(/requires a value/i);
  });
});
