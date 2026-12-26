import type { Intersection } from 'three';
import {
  Box3,
  CircleGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';

import { boardFace, withoutParts } from '../../core/board.ts';
import type { Board, Part } from '../../core/board.ts';
import type { Artwork } from './board/artwork.ts';
import { glow } from './board/glow.ts';
import { substrate } from './board/substrate.ts';
import { cameras } from './cameras.ts';
import type { Orbit } from './cameras.ts';
import { onTip, tipPixels } from './geometry.ts';
import type { Camera, PickPoint, Point } from './geometry.ts';
import { microscope } from './lighting.ts';
import type { Lighting } from './lighting.ts';
import { bodyContact, components } from './parts/assembly.ts';
import { stepMeshes, stepContact } from './parts/step.ts';
import { indexInstances } from './picking.ts';
import { presentation } from './presentation.ts';
import { depositMeshes, deposits, flushDeposits, tailDeposits } from './solder/deposits.ts';
import { metalDetail } from './solder/detail.ts';
import {
  solderContact,
  solderJoints,
  terminalMeshes,
  solderMeshes,
  bareLands,
} from './solder/solder.ts';
import { estimatedTails } from './solder/tails.ts';

export type Contact = PickPoint & {
  readonly back: boolean;
  readonly z?: number;
};

/** The two leads of the meter. */
export type Lead = 'red' | 'black';

export interface Display {
  readonly back: boolean;
  readonly linked: boolean;
  readonly fit: number;
  readonly net: string;
  /** Places that are drawn without their part. */
  readonly removedParts: readonly string[];
  readonly leads: Readonly<Record<Lead, Contact | null>>;
  readonly lighting: Lighting;
  readonly mode: 'Microscope' | '3D' | 'Boardview';
}

const circleSegments = 32;
const flat = { turn: 0, tilt: 0 };
const hitTolerance = 0.00001;
const leadNames = ['black', 'red'] as const;
const discShare = 0.7;

const tipMaterial = (color: string) =>
  new MeshBasicMaterial({
    toneMapped: false,
    color,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
    transparent: true,
  });

// The light rim keeps both tips visible on red boards and dark parts. Each tip has a radius of 1 before scaling.
const tipMesh = (fill: string, order: number) => {
  const disc = new Mesh(new CircleGeometry(discShare, circleSegments), tipMaterial(fill));
  const ring = new Mesh(new RingGeometry(discShare, 1, circleSegments), tipMaterial('#dfe5ea'));

  disc.renderOrder = order;
  ring.renderOrder = order;
  disc.add(ring);

  return {
    mesh: disc,
    area: new Box3(),
    dispose() {
      for (const part of [disc, ring]) {
        part.geometry.dispose();
        part.material.dispose();
      }
    },
  };
};

/** Build one face. Name the parts of the other face to show the leads that come through from there. */
export const populate = (
  board: Board,
  back: boolean,
  opposite: readonly Part[],
): {
  group: Group;
  parts: ReturnType<typeof components>;
  models: ReturnType<typeof stepMeshes>;
  joints: ReturnType<typeof solderJoints>;
  inferred: ReturnType<typeof deposits>;
  showDetail: ReturnType<typeof metalDetail>['show'];
  dispose: () => void;
} => {
  const models = stepMeshes(board, back);
  const tails = estimatedTails(board.parts, opposite);
  const parts = [...components(board, back, tails), ...models];
  const joints = solderJoints(board, models);
  const detail = metalDetail();
  const solder = solderMeshes(board, models, joints, detail);
  const inferred = [...deposits(board, joints), ...tailDeposits(tails)];
  const pooled = depositMeshes([...inferred, ...flushDeposits(joints)], detail);
  const lands = bareLands(board, detail);

  const leads = terminalMeshes(
    {
      ...board,
      parts: board.parts.filter((part) => part.models.length === 0),
    },
    detail,
  );

  const group = new Group();

  if (back) {
    group.position.z = -board.thickness;
    group.scale.z = -1;
  }

  for (const mesh of [...parts, ...leads, ...solder, ...pooled, ...lands]) {
    group.add(mesh);
  }

  // The pick index holds the full surfaces even when the displayed triangles change.
  indexInstances(group, [...parts, ...leads, ...solder, ...lands]);

  return {
    group,
    parts,
    models,
    joints,
    inferred,
    showDetail: detail.show,
    dispose() {
      detail.dispose();

      for (const mesh of [...solder, ...pooled, ...leads, ...parts, ...lands]) {
        mesh.dispose();
        mesh.geometry.dispose();
      }

      for (const mesh of parts) {
        mesh.material.emissiveMap?.dispose();
        mesh.material.map?.dispose();
        mesh.material.dispose();
      }

      for (const batch of [lands, solder, pooled, leads]) {
        const metal = batch[0]?.material;

        metal?.bumpMap?.dispose();
        metal?.dispose();
      }
    },
  };
};

const bothFaces = (board: Board) => ({
  front: populate(board, false, board.back.parts),
  rear: populate(boardFace(board, true), true, board.parts),
});

// Keep the inspected board coordinate under the camera while the slab turns about its midplane.
export const turnBoard = (
  root: Group,
  view: Camera,
  width: number,
  board: Board,
  angle: number,
): Camera => {
  const middle = board.width / 2;
  const half = board.thickness / 2;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);

  root.rotation.y = angle;
  root.position.set(middle * (1 - cosine) + half * sine, 0, middle * sine + half * (cosine - 1));
  const offset = width / 2 - view.x - middle * view.scale;

  return { ...view, x: view.x + offset * (1 - cosine) };
};

export const hitContact = (
  root: Group,
  hit: Intersection,
  thickness: number,
  back: boolean,
): Contact | null => {
  const local = root.worldToLocal(hit.point.clone());
  const z = back ? -local.z - thickness : local.z;

  if (z < -hitTolerance) {
    return null;
  }

  const owner = stepContact(hit, z) ?? bodyContact(hit) ?? solderContact(hit);

  return { x: local.x, y: -local.y, z: Math.max(0, z), back, ...owner };
};

export const surface = (
  board: Board,
): {
  board: Board;
  canvas: HTMLCanvasElement;
  coat: (sides: readonly Artwork[]) => void;
  resize: (width: number, height: number) => void;
  aim: (view: Camera, display: Display, orbit: Orbit) => void;
  draw: (view: Camera, display: Display, orbit: Orbit) => void;
  ground: (point: Point) => Point | null;
  settled: () => boolean;
  locate: (point: Point) => Contact | null;
  leadAt: (point: Point) => Lead | null;
  dispose: () => void;
} => {
  const origin = new Vector3();
  const renderer = new WebGLRenderer({ alpha: true, depth: false });
  const scene = new Scene();
  const rig = cameras();
  const laminate = substrate(board, renderer.capabilities.maxTextureSize);

  let { front, rear } = bothFaces(board);
  let removed = '';
  const assembly = new Group();
  const root = new Group();

  const connection = glow(board);

  assembly.add(front.group, rear.group);
  root.add(laminate.mesh, assembly, connection.group);
  scene.add(root);
  let frame: number | undefined;
  let flipped = false;
  let previous: Display | undefined;
  const light = microscope(renderer, scene, board);

  const tips = {
    red: tipMesh('#ff5146', 1),
    black: tipMesh('#15181b', 2),
  };

  scene.add(tips.red.mesh, tips.black.mesh);
  const screen = presentation(renderer, scene, light.glare);
  let size = { width: 1, height: 1 };

  // Disposal only frees GPU copies, so the next draw uploads the kept scene again. After a restore
  // three.js forgets the old copies, so free them while the context is still lost.
  const release = () => {
    front.dispose();
    rear.dispose();
    laminate.dispose();
    connection.dispose();
    tips.red.dispose();
    tips.black.dispose();
    screen.dispose();
  };

  renderer.domElement.addEventListener('webglcontextlost', release);

  // The canvas goes blank before the browser reports the loss.
  const settled = () => frame === undefined && !renderer.getContext().isContextLost();

  const rework = ({ removedParts }: Display) => {
    const next = removedParts.join('\n');

    if (next === removed) {
      return;
    }

    removed = next;
    assembly.clear();
    front.dispose();
    rear.dispose();
    ({ front, rear } = bothFaces(withoutParts(board, removedParts)));
    assembly.add(front.group, rear.group);
    screen.prepare();
  };

  const aim = (view: Camera, display: Display, orbit: Orbit) => {
    const angle = display.back ? Math.PI : 0;
    const physicalOrbit = display.mode === '3D' ? orbit : flat;
    const current = turnBoard(root, view, size.width, board, angle);

    if (frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
      root.updateMatrixWorld(true);
    }

    return rig.frame(current, size, physicalOrbit);
  };

  const render = (camera: ReturnType<typeof rig.frame>, lighting: Lighting) => {
    light.adjust({ ...lighting, rotation: root.rotation.y, populated: assembly.visible, removed });
    screen.draw(camera, assembly.visible);
  };

  const showLead = (name: Lead, display: Display, camera: ReturnType<typeof rig.frame>) => {
    const contact = display.leads[name];
    const tip = tips[name].mesh;
    const technical = display.mode === 'Boardview';

    tip.visible = contact?.back === flipped;

    if (contact) {
      const z = technical ? 0 : (contact.z ?? 0);

      const elevation = contact.back ? -board.thickness - z : z;

      tip.position.set(contact.x, -contact.y, elevation);
      root.localToWorld(tip.position);
      tip.quaternion.copy(camera.quaternion);
      const depth = -origin.copy(tip.position).applyMatrix4(camera.matrixWorldInverse).z;
      const units = camera.projectionMatrix.elements[5];
      const factor = display.mode === '3D' ? depth : 1;

      tip.scale.setScalar((tipPixels * 2 * factor) / (size.height * units));
    }
  };

  // The tip faces the camera, so at an angle its lower half would sink into the board. Move it along
  // the line of sight until its lowest point touches the contact. Its place on the screen stays.
  const liftTip = (tip: Mesh, camera: ReturnType<typeof rig.frame>, tilt: number) => {
    const height = camera.position.z - tip.position.z;

    if (height > 0) {
      const share = height / (height + tip.scale.x * Math.sin(tilt));

      tip.position.lerpVectors(camera.position, tip.position, share);
      tip.scale.multiplyScalar(share);
    }
  };

  const areasOnFace = (leads: Display['leads'], tilt: number, back: boolean) =>
    leadNames.flatMap((name) => {
      const contact = leads[name];

      if (contact?.back !== back) {
        return [];
      }

      const { mesh, area } = tips[name];
      const radius = mesh.scale.x / Math.cos(tilt);

      area.min.set(contact.x - radius, -contact.y - radius, -Infinity);
      area.max.set(contact.x + radius, -contact.y + radius, Infinity);

      return [area];
    });

  const showMetal = (view: Camera, display: Display, tilt: number, projection: number) => {
    // At an angle the near edge of the viewport magnifies the board plane more than its center.
    const perspective = Math.tan(tilt) / projection;
    const density = view.scale * renderer.getPixelRatio() * (1 + perspective);

    front.showDetail(density, areasOnFace(display.leads, tilt, false));
    rear.showDetail(density, areasOnFace(display.leads, tilt, true));
  };

  return {
    board,
    aim,
    canvas: renderer.domElement,
    coat: laminate.coat,
    settled,
    ground(point) {
      const hit = rig.ground(point);

      if (!hit || !flipped) {
        return hit;
      }

      return { x: board.width - hit.x, y: hit.y };
    },
    resize(width, height) {
      size = { width, height };
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.setSize(width, height, false);
    },
    locate(point) {
      if (!settled()) {
        return null;
      }

      const targets = assembly.visible ? [root] : [laminate.mesh];
      const hit = rig.ray(point).intersectObjects(targets, true)[0];

      if (!hit) {
        return null;
      }

      return hitContact(root, hit, board.thickness, flipped);
    },
    leadAt(point) {
      if (!settled()) {
        return null;
      }

      const { direction } = rig.ray(point).ray;
      const depth = (name: Lead) => direction.dot(tips[name].mesh.position);

      const hits = leadNames.filter((name) => {
        const { mesh } = tips[name];

        return mesh.visible && onTip(rig.project(mesh.position), point, 1);
      });

      // Lift the tip that is seen: the nearest one, or black, which is drawn last, at equal depth.
      return hits.toSorted((one, other) => depth(one) - depth(other)).at(0) ?? null;
    },
    draw(view, display, orbit) {
      const technical = display.mode === 'Boardview';

      const animate =
        display.mode === '3D' && previous?.mode === '3D' && previous.back !== display.back;

      previous = display;
      rework(display);
      flipped = display.back;
      const camera = aim(view, display, orbit);

      laminate.show(technical, display.net, display.back);
      assembly.visible = !technical;
      connection.show(display.net, !technical);

      for (const name of leadNames) {
        showLead(name, display, camera);
      }

      if (!technical) {
        const tilt = display.mode === '3D' ? orbit.tilt : 0;

        showMetal(view, display, tilt, camera.projectionMatrix.elements[5]);

        for (const name of leadNames) {
          liftTip(tips[name].mesh, camera, tilt);
        }
      }

      if (animate && !globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const angle = flipped ? Math.PI : 0;
        const start = performance.now();
        const duration = 340;

        const tick = (now: number) => {
          const progress = Math.min(1, Math.max(0, (now - start) / duration));

          const rotation =
            angle + ((flipped ? -1 : 1) * Math.PI * (1 + Math.cos(progress * Math.PI))) / 2;

          const current = turnBoard(root, view, size.width, board, rotation);

          render(rig.frame(current, size, orbit), display.lighting);
          frame = progress < 1 ? requestAnimationFrame(tick) : undefined;
        };

        tick(start);
      } else {
        render(camera, display.lighting);
      }
    },
    dispose() {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }

      renderer.domElement.removeEventListener('webglcontextlost', release);
      light.dispose();
      release();
      renderer.dispose();
    },
  };
};
