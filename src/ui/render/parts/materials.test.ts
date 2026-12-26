import { expect, it } from '@effect/vitest';
import {
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Scene,
  Texture,
  WebGLRenderer,
} from 'three';

import boost from '../../../../boards/ap3012k/board.json';
import sensor from '../../../../boards/bme280/board.json';
import { coating } from '../board/coating.ts';
import { fakeContext } from '../fixtures/fakeContext.ts';
import { microscope } from '../lighting.ts';
import { resolvePlacement } from './markings.ts';
import { verticalLed } from './materials.ts';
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

it('separates LED batches by the local terminal axis, independent of board rotation', () => {
  const part = boost.parts.find((p) => p.reference === 'D1');

  if (!part) {
    throw new Error('Missing LED');
  }

  const vertical = { ...part, angle: -90 };
  const rotated = { ...vertical, pads: part.pads.map((pad) => ({ ...pad, x: pad.y, y: pad.x })) };
  expect(verticalLed(part)).toBe(false);
  expect(verticalLed(vertical)).toBe(true);
  expect(verticalLed(rotated)).toBe(false);

  const meshes = stepMeshes({ ...boost, markings: [], parts: [part, vertical, rotated] }, false);
  expect(meshes.map((mesh) => mesh.count)).toEqual([2, 1]);
  expect(new Set(meshes.map((mesh) => mesh.material.customProgramCacheKey())).size).toBe(2);
});

it('attenuates both plated faces and mixed STEP metal without applying studio light to mask', () => {
  const scene = new Scene();
  const { canvas, context } = fakeContext();
  const renderer = new WebGLRenderer({ canvas, context });
  const front = new MeshStandardMaterial({ metalness: 1, metalnessMap: new Texture() });
  const rear = front.clone();

  const chip = stepMeshes({ ...boost, markings: [] }, false).find((m) =>
    m.name.includes('SOT-23-5'),
  );

  if (!chip) {
    throw new Error('Missing chip');
  }

  scene.add(new Mesh(undefined, [front, new MeshBasicMaterial(), rear]), chip);
  const light = microscope(renderer, scene, boost);

  const settings = {
    diffused: true,
    brightness: 100,
    reflection: 40,
    angle: 0,
    rotation: 0,
    populated: true,
    removed: '',
  };

  light.adjust(settings);
  expect(light.glare.value).toBe(0.5);

  for (const material of [front, rear, chip.material]) {
    expect(material.metalness).toBe(1);
  }

  expect(front.envMap).toBeNull();
  expect(rear.envMap).toBeNull();
  expect(chip.material.envMap).toBe(scene.environment);
  expect(chip.material.envMapIntensity).toBeGreaterThan(0);
  light.adjust({ ...settings, reflection: 0 });
  expect(light.glare.value).toBe(0);
  expect(chip.material.metalness).toBe(1);
  light.adjust({ ...settings, diffused: false, reflection: 80 });
  expect(light.glare.value).toBe(1);
  expect(chip.material.envMap).toBe(scene.environment);
  expect(front.envMap).toBeNull();
  expect(chip.material.metalness).toBe(1);
  expect(front.metalness).toBe(1);
  light.dispose();
  renderer.dispose();
});
