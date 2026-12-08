import type { Solution } from './simulation.ts';

export interface VoltmeterLeads {
  readonly red: string;
  readonly black: string;
}

// An ideal DC voltmeter: its input resistance is far above any node it probes on a powered board,
// so it does not load the circuit.
export const readVoltmeter = (solution: Solution, leads: VoltmeterLeads): number | undefined => {
  const red = solution.nodeVolts.get(leads.red);
  const black = solution.nodeVolts.get(leads.black);

  return red === undefined || black === undefined ? undefined : red - black;
};
