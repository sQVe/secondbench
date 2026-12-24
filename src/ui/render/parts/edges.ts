import {
  BoxGeometry,
  ExtrudeGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Path,
  Shape,
} from 'three';
import type { BufferGeometry } from 'three';

import type { Pad, Part } from '../../../core/board.ts';
import { local, placement, radians } from '../placement.ts';
import { bodyDepth, elevation, packageBody } from './packages.ts';

type Body = NonNullable<ReturnType<typeof packageBody>>;

/** Metal in the edge of a body. It carries the contact of one pad. */
interface Edge {
  readonly part: Part;
  readonly pad: Pad;
  readonly pose: Matrix4;
  readonly finish: keyof typeof finishes;
  /** The same key means the same geometry. */
  readonly key: string;
  readonly geometry: () => BufferGeometry;
}

const finishes = { tin: '#c3c5c2', gold: '#d2ad58' };
const thickness = 0.03;
const minimumRim = 0.2;

const arrayEnds = (part: Part, body: Body): Edge[] => {
  const depth = bodyDepth(body);
  const vertical = body.axis === 1;
  const pitch = body.pitch ?? 1;
  const length = Math.min(pitch, depth) / 2;
  const coverage = 0.52;
  const width = pitch * coverage;
  const size = vertical ? { x: width, y: length } : { x: length, y: width };
  const limit = ((vertical ? body.width : body.height) - width) / 2;

  return part.pads.map((pad) => {
    const place = local(pad, part, radians(part.angle));
    const x = place.x - (body.offsetX ?? 0);
    const y = place.y - body.offset;
    const along = vertical ? x : y;
    const slot = Math.max(-limit, Math.min(limit, along));
    const u = vertical ? slot : (Math.sign(x) * (body.width - length)) / 2;
    const v = vertical ? (Math.sign(y) * (body.height - length)) / 2 : slot;

    const center = new Matrix4().makeTranslation(
      (body.offsetX ?? 0) + u,
      -body.offset - v,
      elevation(body) + depth / 2,
    );

    return {
      part,
      pad,
      pose: placement(part).multiply(center),
      finish: 'tin',
      key: JSON.stringify([size, depth]),
      geometry: () => new BoxGeometry(size.x, size.y, depth),
    };
  });
};

const bounds = (part: Part, pad: Pad) => {
  const places = pad.outline.flat().map((p) => local(p, part, radians(part.angle)));
  const xs = places.map(({ x }) => x);
  const ys = places.map(({ y }) => y);

  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
};

const moduleEdge = (part: Part, body: Body, pad: Pad): Edge[] => {
  const land = bounds(part, pad);
  const x = body.offsetX ?? 0;
  const right = x + body.width / 2;
  const left = x - body.width / 2;
  const bottom = body.offset + body.height / 2;
  const top = body.offset - body.height / 2;

  const rim = {
    left: Math.max(land.left, left),
    right: Math.min(land.right, right),
    top: Math.max(land.top, top),
    bottom: Math.min(land.bottom, bottom),
  };

  const past = Math.max(land.right - right, left - land.left, land.bottom - bottom, top - land.top);

  const shown = Math.min(rim.right - rim.left, rim.bottom - rim.top);

  if (past < minimumRim || shown < minimumRim) {
    return [];
  }

  const holes = part.pads.flatMap(({ drill, ...hole }) => {
    const place = local(hole, part, radians(part.angle));
    const r = drill / 2;

    const across = place.x - r > rim.left && place.x + r < rim.right;
    const along = place.y - r > rim.top && place.y + r < rim.bottom;
    const inside = across && along;

    return drill > 0 && inside ? [{ x: place.x, y: place.y, r }] : [];
  });

  const geometry = () => {
    const shape = new Shape()
      .moveTo(rim.left, -rim.top)
      .lineTo(rim.right, -rim.top)
      .lineTo(rim.right, -rim.bottom)
      .lineTo(rim.left, -rim.bottom)
      .closePath();

    for (const hole of holes) {
      shape.holes.push(new Path().absarc(hole.x, -hole.y, hole.r, 0, Math.PI * 2));
    }

    return new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  };

  const height = elevation(body) + bodyDepth(body);
  const pose = placement(part).multiply(new Matrix4().makeTranslation(0, 0, height));

  return [{ part, pad, pose, finish: 'gold', key: JSON.stringify([rim, holes]), geometry }];
};

const edgesOf = (part: Part): Edge[] => {
  const body = packageBody(part);

  if (!body || part.models.length > 0) {
    return [];
  }

  if (body.kind === 'array') {
    return arrayEnds(part, body);
  }

  // A board soldered flat carries each land that runs out past its wall on its own rim.
  return part.fit?.type === 'module' && body.kind === 'through'
    ? part.pads
        .filter((pad) => pad.drill === 0 && pad.number !== '')
        .flatMap((pad) => moduleEdge(part, body, pad))
    : [];
};

export const edgeMetal = (
  parts: readonly Part[],
): {
  mesh: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  parts: Part[];
  pads: Pad[];
}[] => {
  const groups = Map.groupBy(parts.flatMap(edgesOf), ({ finish, key }) => finish + key);

  return Array.from(groups.values(), (edges) => {
    const [first] = edges;

    const material = new MeshStandardMaterial({
      color: finishes[first?.finish ?? 'tin'],
      roughness: 0.35,
      metalness: 0.8,
    });

    const mesh = new InstancedMesh(first?.geometry(), material, edges.length);

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    edges.forEach(({ pose }, index) => mesh.setMatrixAt(index, pose));

    return { mesh, parts: edges.map(({ part }) => part), pads: edges.map(({ pad }) => pad) };
  });
};
