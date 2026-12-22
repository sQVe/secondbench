import type { BufferGeometry } from 'three';
import { InstancedMesh, Matrix4, MeshStandardMaterial } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Part } from '../../core/board.ts';
import { local, radians } from './geometry.ts';
import { packageBody } from './packages.ts';
import { placement } from './placement.ts';

interface Pin {
  part: Part;
  pose: Matrix4;
  width: number;
  rise: number;
  reach: number;
}

const rowOffset = 0.5;
const pinFraction = 0.25;
const projection = 2;
const bevelFraction = 0.125;

export const headerPins = (part: Part): Pin[] => {
  const body = packageBody(part);

  if (body?.evidence !== 'bent-rows' || body.pitch === undefined || part.models.length > 0) {
    return [];
  }

  const { pitch, opening = 1 } = body;
  const horizontal = body.axis === 0;
  const center = horizontal ? (body.offsetX ?? 0) : body.offset;
  const length = horizontal ? body.width : body.height;
  const alongX = opening > 0 ? 0 : Math.PI;
  const angle = horizontal ? alongX : (-opening * Math.PI) / 2;
  const rotation = new Matrix4().makeRotationZ(angle);
  const positions = part.pads.map((pad) => local(pad, part, radians(part.angle)));
  const distances = positions.map((p) => opening * (center - (horizontal ? p.x : p.y)));
  const nearest = Math.min(...distances);
  const tip = body.kind === 'header' ? length / 2 + pitch * projection : -length / 2;

  return positions.map((p, index) => {
    const distance = distances[index] ?? nearest;
    const row = Math.round((distance - nearest) / pitch);
    const rise = pitch * (row + rowOffset);
    const reach = distance + tip;
    const width = Math.min(pitch * pinFraction, (part.pads[index]?.drill ?? 0) * Math.SQRT1_2);

    const pose = placement(part)
      .multiply(new Matrix4().makeTranslation(p.x, -p.y, 0))
      .multiply(rotation);

    return { part, pose, width, rise, reach };
  });
};

export const headerMetal = (
  parts: readonly Part[],
): {
  mesh: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  parts: Part[];
}[] => {
  const groups = Map.groupBy(parts.flatMap(headerPins), ({ width, rise, reach }) =>
    JSON.stringify([width, rise, reach]),
  );

  const batches = [];

  for (const pins of groups.values()) {
    const first = pins[0];

    if (!first) {
      continue;
    }

    const { width, rise, reach } = first;
    const radius = width * bevelFraction;
    const upright = new RoundedBoxGeometry(width, width, rise, 1, radius).translate(0, 0, rise / 2);

    const arm = new RoundedBoxGeometry(reach + width / 2, width, width, 1, radius).translate(
      (reach - width / 2) / 2,
      0,
      rise,
    );

    const geometry = mergeGeometries([upright, arm]);

    const material = new MeshStandardMaterial({
      color: '#c6b789',
      roughness: 0.33,
      metalness: 0.8,
    });

    const mesh = new InstancedMesh(geometry, material, pins.length);

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    pins.forEach((pin, index) => mesh.setMatrixAt(index, pin.pose));
    batches.push({ mesh, parts: pins.map((pin) => pin.part) });
  }

  return batches;
};
