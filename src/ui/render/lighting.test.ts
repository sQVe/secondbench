import { afterEach, expect, it, vi } from '@effect/vitest';
import {
  DirectionalLight,
  SpotLight,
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
import { fakeContext } from './fixtures/fakeContext.ts';
import { lightingChanges, microscope, reflections } from './lighting.ts';

const front = {
  diffused: true,
  angle: 0,
  rotation: 0,
  populated: true,
  removed: '',
  brightness: 100,
  reflection: 80,
};

const idle = { lamp: false, shadow: false, exposure: false, reflection: false };
const all = { lamp: true, shadow: true, exposure: true, reflection: true };

it.each([
  ['initial draw', undefined, front, all],
  ['camera movement', front, { ...front }, idle],
  ['brightness', front, { ...front, brightness: 120 }, { ...idle, exposure: true }],
  ['reflection', front, { ...front, reflection: 0 }, { ...idle, reflection: true }],
  ['diffuser', front, { ...front, diffused: false }, { ...all, exposure: false }],
  ['lamp angle', front, { ...front, angle: 90 }, { ...all, exposure: false }],
  ['flip', front, { ...front, rotation: Math.PI }, { ...idle, shadow: true }],
  ['interrupted flip', { ...front, rotation: 1.5 }, front, { ...idle, shadow: true }],
  ['Boardview', front, { ...front, populated: false }, { ...idle, shadow: true }],
  ['Microscope', { ...front, populated: false }, front, { ...idle, shadow: true }],
  [
    'a removed part',
    front,
    { ...front, removed: 'L1' },
    { ...idle, shadow: true, reflection: true },
  ],
] as const)('updates lighting for %s', (_reason, before, after, expected) => {
  expect(lightingChanges(before, after)).toEqual(expected);
});

it('gives metal that joins the board later the same reflections as the rest', () => {
  const scene = new Scene();
  const first = new MeshStandardMaterial({ metalness: 0.8 });
  const late = new MeshStandardMaterial({ metalness: 0.8 });

  scene.environment = new Texture();
  scene.add(new Mesh(new PlaneGeometry(), first));
  reflections(scene);
  scene.add(new Mesh(new PlaneGeometry(), late));
  reflections(scene);

  expect(late.envMap).toBe(scene.environment);
  expect(first.metalness).toBe(0.8);
  expect(late.metalness).toBe(0.8);
});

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

it('switches the source and glare independently without changing metal finishes', () => {
  const { canvas, context } = fakeContext();
  const renderer = new WebGLRenderer({ canvas, context });
  const scene = new Scene();
  const finish = new MeshStandardMaterial({ metalness: 0.8 });
  const mesh = new Mesh(new PlaneGeometry(), finish);

  scene.add(mesh);
  const light = microscope(renderer, scene, board);
  const lamp = scene.children.find((source) => source instanceof SpotLight);

  light.adjust(front);
  const soft = scene.environment;
  const radius = lamp?.shadow.radius ?? 0;

  light.adjust({ ...front, diffused: false });
  expect(lamp?.shadow.radius).toBeLessThan(radius);
  expect(scene.environment).not.toBe(soft);
  expect(finish.envMap).toBe(scene.environment);
  light.adjust({ ...front, reflection: 0 });
  expect(light.glare.value).toBe(0);
  expect(finish.metalness).toBe(0.8);
  expect(finish.envMap).toBe(soft);
  light.dispose();
  mesh.geometry.dispose();
  finish.dispose();
  renderer.dispose();
});

it('keeps a soft contact shadow under parts as the lamp turns', () => {
  const { canvas, context } = fakeContext();
  const renderer = new WebGLRenderer({ canvas, context });
  const scene = new Scene();
  const light = microscope(renderer, scene, board);

  light.adjust(front);

  const shadows = scene.children.filter((source): source is DirectionalLight | SpotLight => {
    const lamp = source instanceof DirectionalLight || source instanceof SpotLight;

    return lamp && source.castShadow;
  });

  const initial = shadows.map((source) => source.position.clone());

  light.adjust({ ...front, angle: 90 });

  const fixed = shadows.filter((source, index) => initial[index]?.equals(source.position) ?? false);

  expect(fixed).toHaveLength(1);
  expect(fixed[0]?.shadow.radius).toBeGreaterThan(1);
  expect(shadows).toHaveLength(2);
  expect(shadows.find((source) => source instanceof SpotLight)?.penumbra).toBeGreaterThan(0);
  light.dispose();
  renderer.dispose();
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
  const { canvas, context } = fakeContext();
  const renderer = new WebGLRenderer({ canvas, context });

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
