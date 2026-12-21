import { describe, expect, it } from '@effect/vitest';

import examples from '../../../boards/gm702b/examples.json';
import { board, drills, onTip, pick, unproject, zoom } from './geometry.ts';

describe('Front surface', () => {
  it('exposes the metal termination but excludes the ceramic body', () => {
    expect(pick(examples.endCap)?.pad?.id).toBe(examples.endCap.padId);
    expect(pick(examples.ceramic)?.pad).toBeNull();
    expect(pick(examples.besideToe)?.pad).toBeNull();
  });

  it('connects both rows of exposed IC leads to their pads without widening the copper', () => {
    expect(pick(examples.lead)?.pad?.id).toBe(examples.lead.padId);
    expect(pick(examples.oppositeLead)?.pad?.id).toBe(examples.oppositeLead.padId);
    expect(pick(examples.besideLead)?.pad).toBeNull();
    expect(pick(examples.housing)?.pad).toBeNull();
  });

  it('only lifts within the visible tip at any zoom', () => {
    const probe = { x: 3.45, y: 2.5 };
    const point = { x: 3.55, y: 2.5 };
    expect(onTip(probe, point, 20)).toBe(true);
    expect(onTip(probe, point, 300)).toBe(false);
  });

  it('keeps individual pad identities even on a shared net', () => {
    expect(drills()).toHaveLength(examples.drills);
    const pads = board.parts.flatMap((part) => part.pads);
    expect(new Set(pads.map((pad) => pad.id)).size).toBe(examples.pads);
    expect(pick(examples.ring)?.pad?.id).toBe(examples.ring.padId);
    expect(pick(examples.resistor)?.pad?.id).toBe(examples.resistor.padId);
  });

  it('excludes the bore, rounded corners, covered lands and space outside the outline', () => {
    expect(pick(examples.bore)?.pad).toBeNull();
    expect(pick(examples.outsideCircle)?.pad).toBeNull();
    expect(pick(examples.outsideCorner)?.pad).toBeNull();
    expect(pick(examples.sensor)?.part?.reference).toBe(examples.sensor.reference);
    expect(pick(examples.sensor)?.pad).toBeNull();
    expect(pick({ x: -0.01, y: 0 })).toBeNull();
  });

  it('uses the offset connector housing and excludes the mounting holes', () => {
    expect(pick(examples.socket)?.part?.reference).toBe(examples.socket.reference);
    expect(pick(examples.mount)?.pad).toBeNull();
  });

  it('keeps the physical point under the cursor through zoom after panning', () => {
    const camera = { x: -12, y: 14, scale: 20 };
    const anchor = { x: 62, y: 64 };
    const next = zoom(camera, anchor, 80);
    expect(unproject(next, anchor)).toEqual({ x: 3.7, y: 2.5 });
  });
});
