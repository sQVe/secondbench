import { expect, it } from '@effect/vitest';
import { MeshBasicMaterial, MeshStandardMaterial } from 'three';

import board from '../../../boards/ap3012k/board.json';
import { stepMeshes } from './parts/step.ts';
import { displayColors } from './presentation.ts';

it('preserves STEP shader variants and separates lit and unlit artwork', () => {
  const meshes = stepMeshes({ ...board, markings: [] }, false);
  const variants = new Set(meshes.map(({ material }) => material.customProgramCacheKey()));

  expect(variants.size).toBeGreaterThan(1);

  const glare = { value: 1 };

  for (const { material } of meshes) {
    displayColors(material, glare);
  }

  const keys = new Set(meshes.map(({ material }) => material.customProgramCacheKey()));
  expect(keys.size).toBe(variants.size);
  const lit = new MeshBasicMaterial();
  const unlit = new MeshBasicMaterial({ toneMapped: false });
  displayColors(lit);
  displayColors(unlit);
  expect(lit.customProgramCacheKey()).not.toBe(unlit.customProgramCacheKey());
});

it('retains sharing between materials with matching programs', () => {
  const a = new MeshStandardMaterial({ metalness: 0.8 });
  const b = new MeshStandardMaterial({ metalness: 0.4 });
  const glare = { value: 1 };
  displayColors(a, glare);
  displayColors(b, glare);
  expect(a.customProgramCacheKey()).toBe(b.customProgramCacheKey());
});

it('prepares a material once', () => {
  const material = new MeshStandardMaterial();
  const glare = { value: 1 };
  displayColors(material, glare);
  const { onBeforeCompile } = material;
  const key = material.customProgramCacheKey();
  displayColors(material, glare);
  expect(material.onBeforeCompile).toBe(onBeforeCompile);
  expect(material.customProgramCacheKey()).toBe(key);
});
