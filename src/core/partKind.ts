import type { Part } from './board.ts';

/** What a part is and does, in words for someone who meets it for the first time. */
export interface PartKind {
  readonly name: string;
  readonly purpose: string;
}

const resistor = { name: 'resistor', purpose: 'Limits how much current flows.' };

const capacitor = {
  name: 'capacitor',
  purpose: 'Stores a little charge and keeps the voltage steady.',
};

const coil = {
  name: 'coil',
  purpose: 'Stores energy while current flows through it. Also called an inductor.',
};

const diode = { name: 'diode', purpose: 'Lets current through in one direction only.' };

const led = { name: 'LED', purpose: 'A diode that lights up when current flows through it.' };

const transistor = {
  name: 'transistor',
  purpose: 'Switches or controls a current when it gets a voltage.',
};

const chip = {
  name: 'chip',
  purpose: 'A whole circuit in one package. Its type number tells what it does.',
};

const stepUp = {
  name: 'step-up converter chip',
  purpose: 'Makes a higher voltage from a lower one, together with a coil and a diode.',
};

const connector = { name: 'connector', purpose: 'Joins the board to a cable or to other boards.' };

const solderBridge = {
  name: 'solder bridge',
  purpose: 'Small pads side by side. Joining or separating them changes how the board is set up.',
};

const testPoint = { name: 'test point', purpose: 'Bare metal to put a lead on.' };

const alignment = {
  name: 'alignment mark',
  purpose: 'Helps the machine that places the parts. It does nothing in the circuit.',
};

const mounting = {
  name: 'mounting hole',
  purpose: 'Holds the board in place. It does nothing in the circuit.',
};

const unknown = { name: 'part', purpose: 'This page does not know what this part does.' };

const roles: Readonly<Record<string, PartKind>> = {
  fiducial: alignment,
  jumper: solderBridge,
  mechanical: mounting,
  'test-point': testPoint,
};

const drawings: Readonly<Record<string, PartKind>> = { led, socket: connector };

/** The letters that start a reference, by common practice. */
const letters: Readonly<Record<string, PartKind>> = {
  C: capacitor,
  D: diode,
  FID: alignment,
  IC: chip,
  J: connector,
  JP: solderBridge,
  L: coil,
  Q: transistor,
  R: resistor,
  TP: testPoint,
  U: chip,
};

/** Tell what a part is from its layout, and else from its type number and its reference. */
export const partKind = ({ layout, fit, value, reference }: Part): PartKind => {
  const placed = roles[layout?.role ?? ''] ?? drawings[fit?.kind ?? ''];

  if (placed !== undefined) {
    return placed;
  }

  if (/^AP3012(?!\d)/u.test(value)) {
    return stepUp;
  }

  const prefix = /^[A-Z]+(?=\d)/u.exec(reference)?.[0] ?? '';

  return letters[prefix] ?? unknown;
};
