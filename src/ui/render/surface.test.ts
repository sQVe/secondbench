import { afterEach, beforeEach, expect, it, vi } from '@effect/vitest';
import {
  BufferGeometry,
  CircleGeometry,
  EventDispatcher,
  Group,
  InstancedMesh,
  Mesh,
  MeshDepthMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import board from '../../../boards/gm702b/board.json';
import examples from '../../../boards/gm702b/examples.json';
import { boardFace } from '../../core/board.ts';
import { cameras } from './cameras.ts';
import { fakeContext } from './fixtures/fakeContext.ts';
import { pick, estimatedJoints } from './geometry.ts';
import type { Point } from './geometry.ts';
import { presentation } from './presentation.ts';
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
  leads: { red: probe, black: null },
  removedParts: [],
  lighting: { diffused: true, brightness: 100, reflection: 80, angle: 16 },
  mode: 'Microscope',
};

const modes = ['Microscope', 'Boardview', '3D'] as const;

const displays = modes.flatMap((mode): Display[] => [
  { ...front, mode },
  { ...front, mode, back: true, leads: { red: { ...probe, back: true }, black: null } },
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
      rect = () => undefined;
      addPath = () => undefined;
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

    return points.map((point) => [view.locate(point), view.leadAt(point)]);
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

// Shadow and copy programs belong to later passes. Only the board materials share the first one.
const recordLinks = (context: WebGL2RenderingContext) => {
  const steps: string[] = [];
  const sources = new Map<WebGLShader, string>();
  const boards = new Set<WebGLProgram>();

  Object.assign(context, {
    shaderSource(shader: WebGLShader, source: string) {
      sources.set(shader, source);
    },
    attachShader(program: WebGLProgram, shader: WebGLShader) {
      if (/#define SHADER_TYPE Mesh(?:Standard|Basic)Material/u.test(sources.get(shader) ?? '')) {
        boards.add(program);
      }
    },
    linkProgram(program: WebGLProgram) {
      const step = boards.has(program) ? 'link board' : 'link pass';

      steps.push(step);
    },
    getProgramInfoLog() {
      steps.push('wait');

      return '';
    },
  });

  return steps;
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

it('rests the whole probe tip on its contact at an angle', () => {
  const add = vi.spyOn(Object3D.prototype, 'add');
  const { view, show } = open();
  const added = add.mock.calls.flat();

  const tip = added.find(
    (object) => object instanceof Mesh && object.geometry instanceof CircleGeometry,
  );

  if (!tip) {
    throw new Error('Expected a probe tip');
  }

  for (const back of [false, true]) {
    show({ ...front, mode: '3D', back, leads: { red: { ...probe, back }, black: null } });
    expect(tip.position.z - tip.scale.x * Math.sin(orbit.tilt)).toBeCloseTo(0);
    expect(view.leadAt({ x: viewport.width / 2, y: viewport.height / 2 })).toBe('red');
  }

  view.dispose();
});

it('finds each lead at its own tip, and the visible one where both sit', () => {
  const { view, show } = open();
  const middle = { x: viewport.width / 2, y: viewport.height / 2 };
  const beside = { ...middle, x: middle.x + 60 };
  const scale = Math.min(viewport.width / board.width, viewport.height / board.height) * 0.9;
  const black = { ...probe, x: probe.x + 60 / scale };

  show({ ...front, leads: { red: probe, black } });
  expect([view.leadAt(middle), view.leadAt(beside)]).toEqual(['red', 'black']);
  show({ ...front, leads: { red: probe, black: probe } });
  expect(view.leadAt(middle)).toBe('black');
  show({ ...front, leads: { red: { ...probe, z: 0.5 }, black: probe } });
  expect(view.leadAt(middle)).toBe('red');
  const nearer = { ...probe, y: probe.y + 2 / scale };

  show({ ...front, mode: '3D', leads: { red: nearer, black: probe } });
  expect(view.leadAt(middle)).toBe('red');
  show({ ...front, leads: { red: probe, black: { ...probe, back: true } } });
  expect(view.leadAt(middle)).toBe('red');
  show({ ...front, leads: { red: null, black: null } });
  expect(view.leadAt(middle)).toBeNull();

  view.dispose();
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

it('draws the parts of a changed board with the same shaders as before', () => {
  let sources: string[] = [];
  const record = (_shader: WebGLShader, source: string) => sources.push(source);

  Object.assign(gpu.context, { shaderSource: record });

  const { view, show } = open();

  show(front);
  const known = new Set(sources);

  sources = [];
  show({ ...front, removedParts: [examples.socket.reference] });
  expect(sources.length).toBeGreaterThan(0);
  expect(sources.filter((source) => !known.has(source))).toEqual([]);
  view.dispose();
});

it('draws a removed part as bare pads, and draws it again once a new one is fitted', () => {
  const { view, show } = open();
  const part = board.parts.find(({ reference }) => reference === examples.socket.reference);

  if (!part) {
    throw new Error('Missing fixture');
  }

  const middle = { x: viewport.width / 2, y: viewport.height / 2 };
  const scale = 20;

  const locate = (removedParts: readonly string[]) => {
    const camera = {
      x: middle.x - examples.socket.x * scale,
      y: middle.y - examples.socket.y * scale,
      scale,
    };

    const display = { ...front, leads: { red: null, black: null }, removedParts };

    view.draw(camera, display, orbit);

    return view.locate(middle)?.meshRef;
  };

  show(front);
  const before = locate([]);

  expect(before).toBeDefined();
  expect(locate([part.reference])).toBeUndefined();
  expect(locate([])).toBe(before);
  const resources = total();

  expect(locate([part.reference])).toBeUndefined();
  expect(locate([])).toBe(before);
  expect(total()).toBe(resources);
  view.dispose();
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
  const blank = before.map(() => [null, null]);

  expect(before[0]).toEqual([expect.objectContaining({ back: display.back }), 'red']);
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
    expect(picks()).toEqual(expected.map(() => [null, null]));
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

it.each(['Microscope', 'Boardview', '3D'] as const)(
  'starts every %s shader link before waiting for one, also after a restore',
  (mode) => {
    const { view, show } = open();
    const steps = recordLinks(gpu.context);

    const firstDraw = () => {
      steps.length = 0;
      show({ ...front, net: '', mode });

      return steps.slice();
    };

    const opened = firstDraw();
    const firstWait = opened.indexOf('wait');

    expect(opened.lastIndexOf('link board')).toBeGreaterThan(0);
    expect(firstWait).toBeGreaterThan(opened.lastIndexOf('link board'));

    // Three waits once for each program it uses, so an equal count means no hidden object was linked.
    expect(opened.filter((step) => step === 'wait')).toHaveLength(
      opened.filter((step) => step !== 'wait').length,
    );

    expect(firstDraw()).toEqual([]);

    gpu.lose();
    expect(firstDraw()).toEqual([]);
    gpu.restore();
    expect(firstDraw()).toEqual(opened);
    view.dispose();
    expect(total()).toBe(0);
    expect(gpu.rejected).toEqual([]);
  },
);

it('compiles the scene once for each context, not on every draw', () => {
  const renderer = new WebGLRenderer({ canvas: gpu.canvas, context: gpu.context });
  const scene = new Scene();
  const camera = new PerspectiveCamera();

  scene.add(new Mesh(new PlaneGeometry(), new MeshStandardMaterial()));
  camera.position.z = 2;
  const screen = presentation(renderer, scene, { value: 1 });
  const compile = vi.spyOn(renderer, 'compile');
  const render = vi.spyOn(renderer, 'render');

  const drawTwice = () => {
    compile.mockClear();

    for (let draw = 0; draw < 2; draw++) {
      render.mockClear();
      screen.draw(camera, true);
      expect(render).toHaveBeenCalledWith(scene, camera);
      expect(compile).toHaveBeenCalledTimes(1);
    }
  };

  drawTwice();
  gpu.lose();
  screen.dispose();
  gpu.restore();
  drawTwice();
  screen.dispose();
  renderer.dispose();
});
