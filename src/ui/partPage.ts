import { Effect } from 'effect';
import { Mount } from 'effect/ui';

import type { PartEstimates } from '../core/correction.ts';

const names: Partial<Record<string, string>> = {
  led: 'LED',
  leadless: 'Leadless chip',
  through: 'Other part with wires',
  array: 'Resistor or capacitor array',
  neutral: 'unknown part',
  other: 'Something else',
};

/** Return what the page calls a kind of part. */
export const nameOf = (kind: string): string =>
  names[kind] ?? kind.charAt(0).toUpperCase() + kind.slice(1);

const listed = 4;

/** List the first parts by name, and count the rest. */
export const partList = (references: readonly string[]): string => {
  const rest = references.length - listed;

  return references.slice(0, listed).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
};

const halts = {
  limit: ' The daily limit for AI was reached.',
  time: ' It took too long, so the AI stopped.',
  unavailable: ' The AI stopped answering.',
};

/** Say how far the AI came. */
export const estimatesNote = ({ asked, sent, estimates, stopped }: PartEstimates): string => {
  const source = sent === 0 ? ' These answers were saved before, so nothing was sent.' : '';
  const halt = stopped ? halts[stopped] : source;

  return `The AI recognised ${estimates.length} of ${asked} kinds of parts.${halt}`;
};

/** Move the focus to a heading. The page before it is gone, so a screen reader would lose its place. */
export const arrive = Mount.make('FocusHeading', {}, (node: HTMLElement) =>
  Effect.sync(() => {
    node.focus();
  }),
);
