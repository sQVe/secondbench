import { expect, it } from '@effect/vitest';
import { Path, Shape, ShapeGeometry, Vector2 } from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

import { tessellate } from './tessellation.ts';

it.each([
  { pitch: 0.18, passes: 4 },
  { pitch: 0.07, passes: 10 },
])('preserves Three.js faces and vertex sharing after $passes passes', ({ pitch, passes }) => {
  const shape = new Shape([
    new Vector2(-1, -0.5),
    new Vector2(1, -0.5),
    new Vector2(0.7, 0.5),
    new Vector2(-1, 0.5),
  ]);

  const slot = new Path([
    new Vector2(-0.3, -0.2),
    new Vector2(-0.3, 0.2),
    new Vector2(0.3, 0.2),
    new Vector2(0.3, -0.2),
  ]);

  shape.holes.push(slot);
  const reference = new TessellateModifier(pitch, passes).modify(new ShapeGeometry(shape));
  const expected = mergeVertices(reference);
  const actual = tessellate(shape, pitch, passes);

  expect(actual.index?.array).toEqual(expected.index?.array);
  expect(actual.getAttribute('position').array).toEqual(expected.getAttribute('position').array);
});
