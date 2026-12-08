import type { ConvergenceAid, SolverNote } from '../../src/core/simulation.ts';
import { errorPrefix } from './bridgeConnection.ts';
import { circuitNodeName } from './deck.ts';

const singularMatrix = /^Warning: singular matrix:\s+check node (\S+)$/;

const aidStarts: ReadonlyMap<string, ConvergenceAid> = new Map([
  ['Note: Starting dynamic gmin stepping', 'dynamicGmin'],
  ['Note: Starting true gmin stepping', 'trueGmin'],
  ['Note: Starting source stepping', 'sourceStepping'],
  ['Note: Transient op started', 'transientOperatingPoint'],
]);

// ngspice reports each aid that fails before it starts the next one, so these lines add nothing to
// the aid notes.
const aidOutcomes: ReadonlySet<string> = new Set([
  'Warning: Dynamic gmin stepping failed',
  'Warning: True gmin stepping failed',
  'Warning: source stepping failed',
  'Note: Transient op finished successfully',
]);

const readNote = (text: string): SolverNote | undefined => {
  const singularNode = singularMatrix.exec(text)?.[1];

  if (singularNode !== undefined) {
    return { _tag: 'singularMatrix', node: circuitNodeName(singularNode) };
  }

  const aid = aidStarts.get(text);

  if (aid !== undefined) {
    return { _tag: 'convergenceAid', aid };
  }

  return aidOutcomes.has(text) ? undefined : { _tag: 'message', text };
};

const noteKey = (note: SolverNote): string => JSON.stringify(note);

export const readSolverNotes = (output: readonly string[]): readonly SolverNote[] => {
  const notes = new Map<string, SolverNote>();

  for (const line of output) {
    const note = line.startsWith(errorPrefix)
      ? readNote(line.slice(errorPrefix.length))
      : undefined;

    if (note !== undefined) {
      notes.set(noteKey(note), note);
    }
  }

  return [...notes.values()];
};
