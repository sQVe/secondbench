import { Schema } from 'effect';
import { Box3, Group, Matrix4, Mesh, MeshBasicMaterial, Raycaster, Triangle, Vector3 } from 'three';
import { OBB } from 'three/addons/math/OBB.js';

import { boardFace } from '../../src/core/board.ts';
import type { Board, Pad } from '../../src/core/board.ts';
import { laminate } from '../../src/ui/render/board/substrate.ts';
import { pick } from '../../src/ui/render/geometry.ts';
import { landFaces } from '../../src/ui/render/lands.ts';
import { bodyParts } from '../../src/ui/render/parts/assembly.ts';
import { stepParts } from '../../src/ui/render/parts/step.ts';
import { indexSlab } from '../../src/ui/render/picking.ts';
import { hitContact } from '../../src/ui/render/surface.ts';
import type { populate } from '../../src/ui/render/surface.ts';

type Assembly = ReturnType<typeof populate>;

export const probeSchema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  back: Schema.Boolean,
  padId: Schema.NullOr(Schema.NonEmptyString),
  bore: Schema.optionalKey(Schema.Boolean),
});

type Probe = typeof probeSchema.Type;

const envelopes = (assembly: Assembly) =>
  assembly.parts.flatMap((mesh) => {
    const parts = bodyParts(mesh) ?? stepParts(mesh);

    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;

    if (!parts || !bounds) {
      throw new Error('Missing component bounds');
    }

    return parts.map((part, index) => {
      const matrix = new Matrix4();

      mesh.getMatrixAt(index, matrix);
      const box = new OBB().fromBox3(bounds);

      box.center.applyMatrix4(matrix);
      box.rotation.setFromMatrix4(matrix);

      return { part, box };
    });
  });

const triangles = (pad: Pad) =>
  landFaces(pad).flatMap(({ faces, points }) => {
    const vertices = points.map((p) => new Vector3(p.x, p.y, 0));

    return faces.map(([a, b, c]) => {
      if (a === undefined || b === undefined || c === undefined) {
        throw new Error('Invalid pad triangle');
      }

      return new Triangle().setFromPointsAndIndices(vertices, a, b, c);
    });
  });

const projection = (box: OBB) => {
  const size = box.halfSize.clone().multiplyScalar(2);
  const bounds = new Box3().setFromCenterAndSize(new Vector3(), size);
  const rotation = box.rotation.clone().transpose();
  const project = (v: Vector3) => v.clone().sub(box.center).setZ(0).applyMatrix3(rotation);

  return (pads: Triangle[]) =>
    pads.some((t) =>
      bounds.intersectsTriangle(new Triangle(project(t.a), project(t.b), project(t.c))),
    );
};

// Conservative review candidates. Voids and terminals can occupy the same envelope as the housing.
export const overlaps = (
  board: Board,
  assembly: Assembly,
): { collisions: string[]; overhangs: string[] } => {
  const bodies = envelopes(assembly);

  const lands = board.parts.flatMap((owner) =>
    owner.pads.map((pad) => ({ owner, pad, faces: triangles(pad) })),
  );

  const collisions = new Set<string>();
  const overhangs = new Set<string>();
  const tolerance = 0.00001;

  for (const [index, { part, box }] of bodies.entries()) {
    box.halfSize.addScalar(-tolerance);

    for (const other of bodies.slice(index + 1)) {
      if (other.part !== part && box.intersectsOBB(other.box)) {
        const pair = [part.reference, other.part.reference].toSorted().join(' / ');

        collisions.add(pair);
      }
    }

    const covered = projection(box);

    for (const { owner, pad, faces } of lands) {
      if (owner !== part && covered(faces)) {
        overhangs.add(part.reference + ' / ' + pad.id);
      }
    }
  }

  return { collisions: [...collisions].toSorted(), overhangs: [...overhangs].toSorted() };
};

const elevationOf = (z: number | undefined) => {
  const precision = 4;

  return z === undefined ? null : Number(z.toFixed(precision));
};

const identity = (picked: ReturnType<typeof pick>) => ({
  actual: picked?.pad?.id ?? null,
  reference: picked?.part?.reference ?? null,
});

export const sample = (
  board: Board,
  front: Assembly,
  rear: Assembly,
  probes: readonly Probe[],
): (Probe & {
  actual: string | null;
  reference: string | null;
  elevation: number | null;
  openBore?: boolean;
})[] => {
  const root = new Group();
  const slab = new Mesh(laminate(board), new MeshBasicMaterial());

  indexSlab(slab);
  root.add(slab, front.group, rear.group);
  const bounds = new Box3().setFromObject(root);
  const height = Math.max(bounds.max.z, -bounds.min.z) + 1;
  const ray = new Raycaster();
  const down = new Vector3(0, 0, -1);

  const results = probes.map(({ x, y, back, padId, bore }) => {
    root.rotation.y = back ? Math.PI : 0;
    root.updateMatrixWorld(true);
    const u = back ? -x : x;

    ray.set(new Vector3(u, -y, height), down);
    const hit = ray.intersectObject(root).at(0);
    const contact = hit ? hitContact(root, hit, board.thickness, back) : null;
    const picked = contact ? pick(boardFace(board, back), contact) : null;

    const elevation = elevationOf(contact?.z);

    const substrate = bore === true ? { openBore: ray.intersectObject(slab).length === 0 } : {};

    return {
      x,
      y,
      back,
      padId,
      ...identity(picked),
      elevation,
      ...substrate,
    };
  });

  slab.geometry.dispose();
  slab.material.dispose();

  return results;
};
