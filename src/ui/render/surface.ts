import {
  CircleGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';

import type { Board } from '../../core/board.ts';
import { components } from './assembly.ts';
import { cameras } from './cameras.ts';
import type { Orbit } from './cameras.ts';
import { onTip, tipPixels } from './geometry.ts';
import type { Camera, Point } from './geometry.ts';
import { microscope } from './lighting.ts';
import type { Lighting } from './lighting.ts';
import { terminalMeshes, solderMeshes } from './solder.ts';
import { substrate } from './substrate.ts';

export type Contact = Point & { readonly z?: number };

export interface Display {
  readonly linked: boolean;
  readonly fit: number;
  readonly net: string;
  readonly probe: Contact | null;
  readonly lighting: Lighting;
  readonly mode: 'Top' | '3D' | 'Boardview';
}

const circleSegments = 32;
const flat = { turn: 0, tilt: 0 };
const hitTolerance = 0.00001;

export const surface = (
  board: Board,
): {
  board: Board;
  canvas: HTMLCanvasElement;
  resize: (width: number, height: number) => void;
  draw: (view: Camera, display: Display, orbit: Orbit) => void;
  ground: (point: Point) => Point | null;
  locate: (point: Point) => Contact | null;
  onProbe: (point: Point) => boolean;
  dispose: () => void;
} => {
  const origin = new Vector3();
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  const scene = new Scene();
  const rig = cameras();
  const laminate = substrate(board, renderer.capabilities.maxTextureSize);
  const parts = components(board);
  const solder = solderMeshes(board);
  const leads = terminalMeshes(board);
  const assembly = new Group();

  assembly.add(...parts, ...leads, ...solder);
  scene.add(laminate.mesh, assembly);
  const light = microscope(renderer, scene, board);

  const tip = new Mesh(
    new CircleGeometry(1, circleSegments),
    new MeshBasicMaterial({
      toneMapped: false,
      color: '#ff5146',
      depthTest: false,
      transparent: true,
    }),
  );

  tip.renderOrder = 1;
  scene.add(tip);
  let size = { width: 1, height: 1 };

  return {
    board,
    canvas: renderer.domElement,
    ground: rig.ground,
    resize(width, height) {
      size = { width, height };
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.setSize(width, height, false);
    },
    locate(point) {
      const targets = assembly.visible ? [assembly, laminate.mesh] : [laminate.mesh];
      const hit = rig.ray(point).intersectObjects(targets, true)[0];

      if (!hit || hit.point.z < -hitTolerance) {
        return null;
      }

      return { x: hit.point.x, y: -hit.point.y, z: Math.max(0, hit.point.z) };
    },
    onProbe(point) {
      if (!tip.visible) {
        return false;
      }

      const marker = rig.project(tip.position);

      return onTip(marker, point, 1);
    },
    draw(view, display, orbit) {
      const technical = display.mode === 'Boardview';
      const physicalOrbit = display.mode === '3D' ? orbit : flat;
      const camera = rig.frame(view, size, physicalOrbit);

      light.adjust(display.lighting);
      laminate.show(technical, display.net);
      assembly.visible = !technical;
      const probe = display.probe;

      tip.visible = probe !== null;

      if (probe) {
        const z = technical ? 0 : (probe.z ?? 0);

        tip.position.set(probe.x, -probe.y, z);
        tip.quaternion.copy(camera.quaternion);
        const depth = -origin.copy(tip.position).applyMatrix4(camera.matrixWorldInverse).z;
        const units = camera.projectionMatrix.elements[5];
        const factor = display.mode === '3D' ? depth : 1;

        tip.scale.setScalar((tipPixels * 2 * factor) / (size.height * units));
      }

      renderer.render(scene, camera);
    },
    dispose() {
      for (const mesh of [...solder, ...leads, ...parts]) {
        mesh.dispose();
        mesh.geometry.dispose();
      }

      for (const mesh of parts) {
        mesh.material.map?.dispose();
        mesh.material.dispose();
      }

      const metal = solder[0]?.material;

      metal?.bumpMap?.dispose();
      metal?.dispose();
      leads[0]?.material.dispose();
      light.dispose();
      laminate.dispose();
      tip.geometry.dispose();
      tip.material.dispose();
      renderer.dispose();
    },
  };
};
