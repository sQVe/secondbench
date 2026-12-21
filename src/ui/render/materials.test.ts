import { expect, it } from '@effect/vitest';

import boost from '../../../boards/ap3012k/board.json';
import sensor from '../../../boards/bme280/board.json';
import { coating } from './coating.ts';
import { resolvePlacement } from './markings.ts';
import { stepMeshes } from './step.ts';

it('distinguishes a declared finish from an estimated one', () => {
  expect(coating(sensor).description).toContain('Estimated green mask');
  expect(coating(boost).trace).toBe('#E0311D');
  const board = { ...boost, finish: { mask: 'Blue', silk: 'Black', metal: 'ENIG' } };
  expect(coating(board)).toMatchObject({ gold: true, trace: '#2163a2', silk: '#201f1d' });
});

it('keeps printed evidence and reported package disagreement on the same placement', () => {
  const part = boost.parts.find((p) => p.reference === 'L1');

  if (!part) {
    throw new Error('Missing fixture');
  }

  const decision = resolvePlacement(boost, part, false);
  expect(resolvePlacement(boost, part, false)).toBe(decision);

  expect(decision).toMatchObject({
    conflict: true,
    shape: 'step',
    finish: 'inductor',
    ink: 'unknown',
  });

  const marks = [{ reference: part.reference, text: '100', angle: 0 }];
  expect(resolvePlacement({ ...boost, markings: marks }, part, false).ink).toBe('observed');
});

it('keeps STEP finishes in one draw per asset and leaves LED light emission off', () => {
  const meshes = stepMeshes({ ...boost, markings: [] }, false);
  const led = meshes.find((m) => m.name.includes('LED'));
  const chip = meshes.find((m) => m.name.includes('SOT-23-5'));

  if (!led || !chip) {
    throw new Error('Missing models');
  }

  expect(led.material.emissive.getHex()).toBe(0);
  expect(led.material.emissiveMap).toBeNull();
  const values = chip.geometry.getAttribute('surfaceFinish');
  const metals = Array.from({ length: values.count }, (_, i) => values.getY(i));
  expect(Math.min(...metals)).toBeLessThan(0.1);
  expect(Math.max(...metals)).toBeGreaterThan(0.7);
  expect(chip.geometry.groups).toHaveLength(0);
});
