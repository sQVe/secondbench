import { expect, test } from 'vitest';

import { readSolverNotes } from './solverNotes.ts';

test('readSolverNotes names singular nodes, convergence aids and other warnings once each', () => {
  const output = [
    'stdout Doing analysis at TEMP = 27.000000 and TNOM = 27.000000',
    'stderr Warning: singular matrix:  check node n_rail_sense',
    'stderr Note: Starting dynamic gmin stepping',
    'stderr Warning: singular matrix:  check node n_rail_sense',
    'stderr Warning: Dynamic gmin stepping failed',
    'stderr Note: Starting true gmin stepping',
    'stderr Warning: True gmin stepping failed',
    'stderr Note: Starting source stepping',
    'stderr Warning: source stepping failed',
    'stderr Note: Transient op started',
    'stderr Note: Transient op finished successfully',
    'stderr Warning: singular matrix:  check node n_buck__input',
    'stderr Warning: singular matrix:  check node 0',
    'stderr Error: Transient op failed, timestep too small',
    'stdout DC solution failed -',
  ];

  expect(readSolverNotes(output)).toEqual([
    { _tag: 'singularMatrix', node: 'rail_sense' },
    { _tag: 'convergenceAid', aid: 'dynamicGmin' },
    { _tag: 'convergenceAid', aid: 'trueGmin' },
    { _tag: 'convergenceAid', aid: 'sourceStepping' },
    { _tag: 'convergenceAid', aid: 'transientOperatingPoint' },
    { _tag: 'singularMatrix', node: 'buck__input' },
    { _tag: 'singularMatrix', node: 'ground' },
    { _tag: 'message', text: 'Error: Transient op failed, timestep too small' },
  ]);
});

test('readSolverNotes gives no notes for a clean solve', () => {
  const output = [
    'stdout Doing analysis at TEMP = 27.000000 and TNOM = 27.000000',
    'stdout Using SPARSE 1.3 as Direct Linear Solver',
    'stdout No. of Data Rows : 1',
  ];

  expect(readSolverNotes(output)).toEqual([]);
});
