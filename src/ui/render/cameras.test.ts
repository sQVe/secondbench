import { describe, expect, it } from '@effect/vitest';
import { Vector3 } from 'three';

import { cameras, orbitDepth } from './cameras.ts';

describe('Bench cameras', () => {
  it('projects a raised contact back onto the same spot in the locked view', () => {
    const rig = cameras();

    const camera = rig.frame(
      { x: 10, y: 15, scale: 20 },
      { width: 800, height: 600 },
      { tilt: 0, turn: 0 },
    );

    const screen = new Vector3(12, -5, 1).project(camera);
    expect((screen.x + 1) * 400).toBeCloseTo(250);
    expect((1 - screen.y) * 300).toBeCloseTo(115);
  });
});

it('intersects a raised surface at the same board point after orbit and zoom', () => {
  const rig = cameras();
  const contact = new Vector3(12, -5, 1.3);

  for (const scale of [20, 200]) {
    rig.frame(
      { x: 400 - 12 * scale, y: 300 - 5 * scale, scale },
      { width: 800, height: 600 },
      { tilt: 0.74, turn: -1.1 },
    );

    const screen = rig.project(contact);
    const ray = rig.ray(screen).ray;
    expect(ray.distanceToPoint(contact)).toBeCloseTo(0);
    const ground = rig.ground(screen);
    expect(ground?.x).not.toBeCloseTo(contact.x);
  }
});

it('avoids unstable pan near edge-on and targets the lower face when orbiting underneath', () => {
  const rig = cameras();
  const size = { width: 800, height: 600 };
  const view = { x: 100, y: 100, scale: 20 };
  const edge = { tilt: 1.572, turn: 0 };
  rig.frame(view, size, edge, orbitDepth(edge, 1.6));
  expect(rig.ground({ x: 400, y: 301 })).toBeNull();
  const below = { tilt: 2.6, turn: 1 };
  rig.frame(view, size, below, orbitDepth(below, 1.6));
  const center = rig.project(new Vector3(15, -10, -1.6));
  expect(center.x).toBeCloseTo(400);
  expect(center.y).toBeCloseTo(300);
});
