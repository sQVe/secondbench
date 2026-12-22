import { expect, it } from '@effect/vitest';

import { lightingChanges } from './lighting.ts';

const front = { angle: 0, rotation: 0, populated: true, brightness: 100, reflection: 80 };
const idle = { lamp: false, shadow: false, exposure: false, reflection: false };
const all = { lamp: true, shadow: true, exposure: true, reflection: true };

it.each([
  ['initial draw', undefined, front, all],
  ['camera movement', front, { ...front }, idle],
  ['brightness', front, { ...front, brightness: 120 }, { ...idle, exposure: true }],
  ['reflection', front, { ...front, reflection: 0 }, { ...idle, reflection: true }],
  ['lamp angle', front, { ...front, angle: 90 }, { ...all, exposure: false }],
  ['flip', front, { ...front, rotation: Math.PI }, { ...idle, shadow: true }],
  ['interrupted flip', { ...front, rotation: 1.5 }, front, { ...idle, shadow: true }],
  ['Boardview', front, { ...front, populated: false }, { ...idle, shadow: true }],
  ['Microscope', { ...front, populated: false }, front, { ...idle, shadow: true }],
] as const)('updates lighting for %s', (_reason, before, after, expected) => {
  expect(lightingChanges(before, after)).toEqual(expected);
});
