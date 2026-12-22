import { afterEach, expect, it, vi } from '@effect/vitest';
import {
  EventDispatcher,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Texture,
  WebGLRenderer,
} from 'three';

import board from '../../../boards/ap3012k/board.json';
import { lightingChanges, microscope } from './lighting.ts';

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

const sampler = 0x8b_5e;

// Runs the real three.js resource tracking without a GPU. Each program samples only the shared table.
const fakeContext = (): WebGL2RenderingContext => {
  const answers: Record<string, unknown> = {
    getContextAttributes: () => ({}),
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    getActiveUniform: () => ({ name: 'dfgLUT', type: sampler, size: 1 }),
    getProgramParameter: (_program: unknown, name: string) =>
      name === 'ACTIVE_ATTRIBUTES' ? 0 : 1,
    getParameter: (name: string) => {
      if (name === 'VERSION') {
        return 'WebGL 2.0';
      }

      return name === 'SCISSOR_BOX' || name === 'VIEWPORT' ? [0, 0, 1, 1] : 16;
    },
  };

  return new Proxy(answers, {
    get: (target, key: string) => target[key] ?? (/^[A-Z]/u.test(key) ? key : () => ({})),
  }) as unknown as WebGL2RenderingContext;
};

const trackTextures = () => {
  const held = new Map<unknown, Set<unknown>>();
  const { addEventListener, removeEventListener } = EventDispatcher.prototype;

  vi.spyOn(EventDispatcher.prototype, 'addEventListener').mockImplementation(function add(
    this: EventDispatcher,
    type,
    listener,
  ) {
    held.set(this, (held.get(this) ?? new Set()).add(listener));
    addEventListener.call(this, type, listener);
  });

  vi.spyOn(EventDispatcher.prototype, 'removeEventListener').mockImplementation(function remove(
    this: EventDispatcher,
    type,
    listener,
  ) {
    held.get(this)?.delete(listener);
    removeEventListener.call(this, type, listener);
  });

  return () =>
    [...held].flatMap(([target, listeners]) =>
      target instanceof Texture && listeners.size > 0 ? [target.name] : [],
    );
};

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  ['without a loss', []],
  ['while the context is lost', ['webglcontextlost']],
  ['after a restore', ['webglcontextlost', 'webglcontextrestored']],
  [
    'after two restores',
    ['webglcontextlost', 'webglcontextrestored', 'webglcontextlost', 'webglcontextrestored'],
  ],
] as const)('leaves no texture holding a renderer closed %s', (_reason, events) => {
  vi.spyOn(console, 'log').mockReturnValue();
  const held = trackTextures();
  const canvas = Object.assign(new EventTarget(), { width: 1, height: 1, style: {} });

  const renderer = new WebGLRenderer({
    canvas: canvas as unknown as HTMLCanvasElement,
    context: fakeContext(),
  });

  const scene = new Scene();
  const mesh = new Mesh(new PlaneGeometry(), new MeshStandardMaterial());

  scene.add(mesh);
  const light = microscope(renderer, scene, board);
  const camera = new PerspectiveCamera();

  camera.position.z = 2;
  renderer.render(scene, camera);
  expect(held()).toContain('DFG_LUT');

  for (const event of events) {
    canvas.dispatchEvent(new Event(event));
    renderer.render(scene, camera);
  }

  light.dispose();
  mesh.geometry.dispose();
  mesh.material.dispose();
  renderer.dispose();
  expect(held()).toEqual([]);
});
