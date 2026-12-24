import { describe, expect, it } from '@effect/vitest';
import { Vector3 } from 'three';

import { cameras } from './cameras.ts';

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

it('avoids unstable pan near edge-on', () => {
  const rig = cameras();
  const size = { width: 800, height: 600 };
  const view = { x: 100, y: 100, scale: 20 };
  const edge = { tilt: 1.572, turn: 0 };
  rig.frame(view, size, edge);
  expect(rig.ground({ x: 400, y: 301 })).toBeNull();
});

const viewport = { width: 1000, height: 700 };
const lowest = { tilt: 1.2566, turn: 0 };
const depthSteps = 2 ** 24;

const wholeBoard = (width: number) => {
  const scale = (viewport.width / width) * 0.67;

  return { x: viewport.width / 2, y: viewport.height / 2, scale };
};

it.each([20, 300, 1000])('tells the layers of a whole %d mm board apart', (width) => {
  const layer = width / 2500;

  for (const zoom of [0.5, 1, 10]) {
    const view = wholeBoard(width);

    for (const orbit of [{ tilt: 0, turn: 0 }, { tilt: 0.66, turn: 0.28 }, lowest]) {
      const camera = cameras().frame({ ...view, scale: view.scale * zoom }, viewport, orbit);
      const corner = new Vector3(width / 2, width / 2, 0);
      const covered = corner.clone().setZ(-layer).project(camera).z;

      expect(((covered - corner.project(camera).z) / 2) * depthSteps).toBeGreaterThan(1);
    }
  }
});

it('keeps a surface just in front of the closest camera and starts the pick there', () => {
  const rig = cameras();
  const camera = rig.frame({ x: 500, y: 350, scale: 100 }, viewport, lowest);
  const forward = camera.getWorldDirection(new Vector3());
  const close = camera.position.clone().addScaledVector(forward, 0.05);
  const shown = close.clone().project(camera);
  expect(shown.z).toBeGreaterThan(-1);
  const { ray, near } = rig.ray({ x: 0, y: 700 });
  const start = ray.at(near, new Vector3()).project(camera);
  expect(start.z).toBeCloseTo(-1);
});
