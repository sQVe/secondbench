import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';
import {
  BufferGeometry,
  EventDispatcher,
  Group,
  InstancedMesh,
  MeshDepthMaterial,
  Vector3,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import board from '../../../boards/gm702b/board.json';
import examples from '../../../boards/gm702b/examples.json';
import { boardFace } from '../../core/board.ts';
import { cameras } from './cameras.ts';
import { fakeContext } from './fixtures/fakeContext.ts';
import { pick, estimatedJoints } from './geometry.ts';
import type { Point } from './geometry.ts';
import { surface, turnBoard } from './surface.ts';
import type { Display } from './surface.ts';

const viewport = { width: 800, height: 600 };
const orbit = { turn: 0.3, tilt: 0.7 };
const probe = { x: board.width / 2, y: board.height / 2, z: 0, back: false };

const front: Display = {
  back: false,
  linked: true,
  fit: 0,
  net: board.parts.flatMap(({ pads }) => pads.map(({ net }) => net)).find(Boolean) ?? '',
  probe,
  lighting: { brightness: 100, reflection: 80, angle: 16 },
  mode: 'Microscope',
};

const modes = ['Microscope', 'Boardview', '3D'] as const;

const displays = modes.flatMap((mode): Display[] => [
  { ...front, mode },
  { ...front, mode, back: true, probe: { ...probe, back: true } },
]);

const paper = () => ({
  width: 0,
  height: 0,
  getContext() {
    const answers: Record<string, unknown> = {
      canvas: this,
      createLinearGradient: () => ({ addColorStop: () => undefined }),
      createRadialGradient: () => ({ addColorStop: () => undefined }),
      measureText: () => ({ width: 1 }),
      getImageData: (_x: number, _y: number, width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
    };

    return new Proxy(answers, {
      get: (target, key: string) => target[key] ?? (() => undefined),
    });
  },
});

let gpu: ReturnType<typeof fakeContext>;
let frames: FrameRequestCallback[];
let held: Map<EventDispatcher, Set<unknown>>;

// Three.js drops these with each context: the room behind the reflections and its shadow material.
const discarded = (target: EventDispatcher) => {
  const inRoom = target instanceof InstancedMesh && target.parent instanceof RoomEnvironment;

  return inRoom || target instanceof MeshDepthMaterial;
};

const total = () => {
  let count = 0;

  for (const [target, listeners] of held) {
    if (!discarded(target)) {
      count += listeners.size;
    }
  }

  return count;
};

beforeEach(() => {
  gpu = fakeContext();
  frames = [];
  held = new Map();
  const { addEventListener, removeEventListener } = EventDispatcher.prototype;

  vi.spyOn(EventDispatcher.prototype, 'addEventListener').mockImplementation(function add(
    this: EventDispatcher,
    type,
    listener,
  ) {
    if (type === 'dispose') {
      held.set(this, (held.get(this) ?? new Set()).add(listener));
    }

    addEventListener.call(this, type, listener);
  });

  vi.spyOn(EventDispatcher.prototype, 'removeEventListener').mockImplementation(function remove(
    this: EventDispatcher,
    type,
    listener,
  ) {
    if (type === 'dispose') {
      held.get(this)?.delete(listener);
    }

    removeEventListener.call(this, type, listener);
  });

  vi.spyOn(console, 'log').mockReturnValue();

  vi.stubGlobal(
    'Path2D',
    class {
      moveTo = () => undefined;
      lineTo = () => undefined;
      closePath = () => undefined;
    },
  );

  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', (tick: FrameRequestCallback) => frames.push(tick));

  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });

  vi.stubGlobal('document', { createElement: paper, createElementNS: () => gpu.canvas });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = () => {
  const view = surface(board);
  const scale = Math.min(viewport.width / board.width, viewport.height / board.height) * 0.9;

  view.resize(viewport.width, viewport.height);

  const show = (display: Display, zoom = 1) => {
    const pixels = scale * zoom;

    const camera = {
      x: viewport.width / 2 - (board.width / 2) * pixels,
      y: viewport.height / 2 - (board.height / 2) * pixels,
      scale: pixels,
    };

    view.draw(camera, display, orbit);
    // A second draw of the same side skips the flip animation.
    view.draw(camera, display, orbit);
  };

  const picks = () => {
    // Every probe in these views sits at the center of the screen.
    const points: Point[] = [{ x: viewport.width / 2, y: viewport.height / 2 }];

    for (let x = 20; x < viewport.width; x += 60) {
      for (let y = 20; y < viewport.height; y += 60) {
        points.push({ x, y });
      }
    }

    return points.map((point) => [view.locate(point), view.onProbe(point)]);
  };

  const tour = () =>
    [1, 20].flatMap((zoom) =>
      displays.map((display) => {
        show(display, zoom);

        return picks();
      }),
    );

  return { view, show, picks, tour };
};

it('turns the same plated contact about the inspection center and returns without drift', () => {
  const root = new Group();
  const rig = cameras();
  const { x, y, padId } = examples.ring;
  const size = { width: 800, height: 600 };
  const view = { x: 400 - x * 120, y: 300 - y * 120, scale: 120 };

  for (const back of [false, true, false]) {
    const angle = back ? Math.PI : 0;
    const camera = turnBoard(root, view, size.width, board, angle);
    rig.frame(camera, size, { tilt: 0, turn: 0 });
    const elevation = back ? -board.thickness : 0;
    const contact = new Vector3(x, -y, elevation);
    const screen = rig.project(root.localToWorld(contact));
    expect(screen.x).toBeCloseTo(400);
    expect(screen.y).toBeCloseTo(300);
    const neighbor = new Vector3(x + 1, -y, elevation);
    const offset = back ? -120 : 120;
    expect(rig.project(root.localToWorld(neighbor)).x).toBeCloseTo(400 + offset);
    const face = boardFace(board, back);
    expect(pick(face, { x, y })?.pad?.id).toBe(padId);
  }
});

it('limits components and probe targets to their mounting face', () => {
  const rear = boardFace(board, true);
  expect(pick(rear, examples.endCap)?.pad).toBeNull();
  const part = board.parts.find((candidate) => candidate.reference === examples.socket.reference);

  if (!part) {
    throw new Error('Missing fixture');
  }

  const fixture = {
    ...board,
    parts: [{ ...part, mounted: false }],
    back: { ...board.back, parts: [{ ...part, mounted: true }] },
  };

  expect(estimatedJoints(fixture.parts[0] ?? part)).toHaveLength(0);
  expect(pick(boardFace(fixture, true), examples.socket)?.part?.reference).toBe(part.reference);
  expect(pick(fixture, examples.socket)?.part).toBeNull();
});

it('frees every resource before a restore and keeps picking exact across repeated losses', () => {
  const { view, tour } = open();
  const before = tour();
  const listeners = total();

  const contacts = before.flat().filter(([contact]) => contact !== null);

  expect(contacts).not.toHaveLength(0);

  for (let loss = 0; loss < 3; loss++) {
    gpu.lose();
    expect(total()).toBe(0);
    gpu.restore();
    expect(tour()).toEqual(before);
    expect(total()).toBe(listeners);
  }

  view.dispose();
  expect(total()).toBe(0);
  expect(gpu.rejected).toEqual([]);
});

it.each(displays)('ignores the blank $mode view with back=$back until it returns', (display) => {
  const { view, show, picks } = open();

  show(display);
  const before = picks();
  const blank = before.map(() => [null, false]);

  expect(before[0]).toEqual([expect.objectContaining({ back: display.back }), true]);
  gpu.lose();
  expect(picks()).toEqual(blank);
  gpu.restore();
  expect(picks()).toEqual(before);
  show(display);
  expect(picks()).toEqual(before);
  view.dispose();
  expect(total()).toBe(0);
  expect(gpu.rejected).toEqual([]);
});

it.each(displays)(
  'accepts a change to $mode with back=$back while the context is lost',
  (display) => {
    const { view, show, picks, tour } = open();

    tour();
    show(display);
    const expected = picks();

    show(front);
    gpu.lose();
    show(display);
    expect(picks()).toEqual(expected.map(() => [null, false]));
    expect(total()).toBe(0);
    gpu.restore();
    show(display);
    expect(picks()).toEqual(expected);
    view.dispose();
    expect(total()).toBe(0);
    expect(gpu.rejected).toEqual([]);
  },
);

it.each([
  ['closes while lost', false],
  ['closes after a restore', true],
])('stops a flip that %s', (_reason, restored) => {
  const { view, show } = open();
  const start = performance.now();

  show({ ...front, mode: '3D' });
  expect(view.settled()).toBe(true);
  view.draw({ x: 0, y: 0, scale: 10 }, { ...front, mode: '3D', back: true }, orbit);
  expect(frames).toHaveLength(1);
  expect(view.settled()).toBe(false);
  gpu.lose();
  frames.pop()?.(start + 100);
  expect(frames).toHaveLength(1);

  if (restored) {
    gpu.restore();
    frames.pop()?.(start + 200);
  }

  view.dispose();
  expect(frames).toHaveLength(0);
  const freed = vi.spyOn(BufferGeometry.prototype, 'dispose');

  gpu.lose();
  expect(freed).not.toHaveBeenCalled();
  gpu.restore();
  expect(total()).toBe(0);
  expect(gpu.rejected).toEqual([]);
});
