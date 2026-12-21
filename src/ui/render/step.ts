import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  InstancedMesh,
  SRGBColorSpace,
} from 'three';
import type { MeshStandardMaterial, Object3D, Intersection } from 'three';

import { footprintKey } from '../../core/board.ts';
import type { Board, Part } from '../../core/board.ts';
import { packagePrint } from './finish.ts';
import { printKey } from './markings.ts';
import { componentMaterial, verticalLed } from './materials.ts';
import { finishMap } from './optics.ts';
import { packageBody } from './packages.ts';
import { placement } from './placement.ts';

type Asset = Board['meshes'][string];
type Mark = Board['markings'][number];
export type StepMesh = InstancedMesh<BufferGeometry, MeshStandardMaterial>;

interface TerminalSet {
  part: Part;
  padId?: string;
  points: { x: number; y: number; z: number }[];
}

const owners = new WeakMap<Object3D, { parts: Part[]; asset: Asset; colors: Uint8Array }>();
const dimensions = 3;
const bytes = (text: string) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

const finishAt = (colors: Uint8Array, index: number) => {
  const start = index * dimensions;
  const radix = 16;

  return Array.from(colors.subarray(start, start + dimensions), (value) =>
    value.toString(radix).padStart(2, '0'),
  ).join('');
};

export const stepParts = (mesh: Object3D): readonly Part[] | undefined => owners.get(mesh)?.parts;

export const terminalSets = (mesh: StepMesh): TerminalSet[] => {
  const owner = owners.get(mesh);

  if (!owner) {
    return [];
  }

  const positions = mesh.geometry.getAttribute('position');

  const point = (i: number) => ({
    x: positions.getX(i),
    y: positions.getY(i),
    z: positions.getZ(i),
  });

  if (owner.asset.terminalFinish === '') {
    return owner.parts.flatMap((part) =>
      (part.estimatedTerminals ?? []).map((lead) => ({
        part,
        padId: lead.padId,
        points: lead.vertices.map(point),
      })),
    );
  }

  const points: TerminalSet['points'] = [];
  const seatingHeight = 0.22;
  const maxHeight = Math.min(owner.asset.terminalMaxZ ?? Infinity, seatingHeight);
  const clearance = 0.02;

  for (let i = 0; i < positions.count; i++) {
    const z = positions.getZ(i);

    if (z < -clearance || z > maxHeight) {
      continue;
    }

    if (finishAt(owner.colors, i) === owner.asset.terminalFinish) {
      points.push(point(i));
    }
  }

  return owner.parts.map((part) => ({ part, points }));
};

// An inferred hit must be a triangle of the same foot that the importer matched to one land.
export const stepContact = (
  hit: Intersection,
  elevation: number,
): { meshRef: string; terminal: boolean; estimatedPadId?: string } | undefined => {
  const owner = owners.get(hit.object);

  if (!owner || hit.instanceId === undefined || !hit.face) {
    return undefined;
  }

  const part = owner.parts[hit.instanceId];

  if (!part) {
    return undefined;
  }

  if (part.estimatedTerminals) {
    const { a, b, c } = hit.face;

    const foot = part.estimatedTerminals.find((lead) =>
      [a, b, c].every((i) => lead.vertices.includes(i)),
    );

    return foot
      ? { meshRef: footprintKey(part), terminal: true, estimatedPadId: foot.padId }
      : { meshRef: footprintKey(part), terminal: false };
  }

  const finish = finishAt(owner.colors, hit.face.a);
  const lowEnough = owner.asset.terminalMaxZ === null || elevation <= owner.asset.terminalMaxZ;

  return {
    meshRef: footprintKey(part),
    terminal: owner.asset.terminalFinish === finish && lowEnough,
  };
};

const geometryFor = (asset: Asset, back: boolean, colors: Uint8Array) => {
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(new Float32Array(bytes(asset.positions).buffer), dimensions);
  const normal = new BufferAttribute(new Int8Array(bytes(asset.normals).buffer), dimensions, true);
  const color = new BufferAttribute(colors, dimensions, true);
  const index = new Uint32Array(bytes(asset.indices).buffer);

  if (back) {
    for (let i = 0; i < position.count; i++) {
      position.setX(i, -position.getX(i));
      normal.setX(i, -normal.getX(i));
    }

    for (let i = 0; i < index.length; i += dimensions) {
      const first = index[i];
      const next = index[i + 1];

      if (first !== undefined && next !== undefined) {
        index[i] = next;
        index[i + 1] = first;
      }
    }
  }

  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', color);
  geometry.setIndex(new BufferAttribute(index, 1));

  return geometry;
};

const printMark = (mesh: StepMesh, part: Part, mark: Mark, back: boolean) => {
  const body = packageBody(part);

  if (!body) {
    return;
  }

  const position = mesh.geometry.getAttribute('position');
  const normal = mesh.geometry.getAttribute('normal');
  const uv = new BufferAttribute(new Float32Array(position.count * 2), 2);
  const half = 0.5;
  const width = body.core || body.width;
  const top = 0.95;

  for (let i = 0; i < position.count; i++) {
    if (normal.getZ(i) > top) {
      uv.setXY(i, position.getX(i) / width + half, position.getY(i) / body.height + half);
    }
  }

  mesh.geometry.setAttribute('uv', uv);
  const map = new CanvasTexture(packagePrint(part, body, mark, back, true));

  map.colorSpace = SRGBColorSpace;
  mesh.material.map = map;
  mesh.material.userData.ink = true;
};

const groupModels = (board: Board, back: boolean) => {
  const groups = new Map<string, { asset: Asset; parts: Part[]; mark: Mark | undefined }>();
  const marks = new Map(board.markings.map((mark) => [mark.reference, mark]));

  for (const part of board.parts) {
    const mark = marks.get(part.reference);

    for (const id of part.models) {
      const asset = board.meshes[id];

      if (!asset) {
        throw new Error('Missing reviewed STEP mesh ' + id);
      }

      const key = JSON.stringify([
        id,
        packageBody(part)?.kind,
        verticalLed(part),
        mark && printKey(part, mark, back),
        part.estimatedTerminals?.map((t) => t.vertices),
      ]);

      const batch = groups.get(key) ?? { asset, parts: [], mark };

      batch.parts.push(part);
      groups.set(key, batch);
    }
  }

  return groups.values();
};

export const stepMeshes = (board: Board, back: boolean): StepMesh[] => {
  const result: StepMesh[] = [];

  for (const { asset, parts, mark } of groupModels(board, back)) {
    const first = parts[0];

    if (!first) {
      continue;
    }

    const colors = bytes(asset.colors);
    const tint = asset.estimatedColors === undefined ? colors : bytes(asset.estimatedColors);
    const geometry = geometryFor(asset, back, tint);

    const material = componentMaterial(geometry, first, null, asset);
    const panel = asset.panelUV !== undefined && !mark;

    if (asset.window || panel) {
      material.map = finishMap(geometry, asset, back);
    }

    const mesh = new InstancedMesh(geometry, material, parts.length);

    mesh.name = asset.file;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    owners.set(mesh, { parts, asset, colors });

    for (const [index, part] of parts.entries()) {
      mesh.setMatrixAt(index, placement(part));
    }

    if (mark && !material.map) {
      printMark(mesh, first, mark, back);
    }

    result.push(mesh);
  }

  return result;
};
