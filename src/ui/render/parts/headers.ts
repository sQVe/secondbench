import type { BufferGeometry } from 'three';
import {
  ExtrudeGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Shape,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import type { Pad, Part } from '../../../core/board.ts';
import { placement, local, radians } from '../placement.ts';
import { tailLength } from '../solder/tails.ts';
import type { Tail } from '../solder/tails.ts';
import { estimatedWires } from '../solder/wires.ts';
import { bodyDepth, chipSocket, elevation, packageBody, shielded } from './packages.ts';

interface Pin {
  part: Part;
  pad: Pad;
  pose: Matrix4;
  width: number;
  breadth?: number;
  rise: number;
  reach: number;
  row: number;
  tinned?: boolean;
  /** The pin is a lead in its own hole, clear of every other contact. */
  wire?: boolean;
  /** The hole that solder fills around the pin, across and along. */
  bore?: Tail['bore'];
}

const rowOffset = 0.5;
const pinFraction = 0.25;
const projection = 2;
const bevelFraction = 0.125;

const uprightPins = (
  part: Part,
  body: NonNullable<ReturnType<typeof packageBody>>,
  pitch: number,
) => {
  const upright = body.evidence === 'vertical-grid' && body.kind === 'header';
  const shroud = body.evidence === 'shrouded-grid';
  const vertical = body.axis === 1;
  const center = vertical ? body.offset : (body.offsetX ?? 0);
  const length = 3.25;
  const lip = 0.8;
  const tip = 0.6;
  const seated = upright ? length * pitch : (body.depth ?? pitch) * lip;
  // The pins of a raised board end just above it, where they are soldered.
  const rise = body.rise === undefined ? seated : body.rise + bodyDepth(body) + tip;

  return part.pads.map((pad) => {
    const p = local(pad, part, radians(part.angle));
    const coordinate = vertical ? p.y : p.x;
    const offset = coordinate - center;
    const across = body.rows === 1 ? 0 : (body.spacing ?? pitch);
    const row = shroud || pad.drill === 0 ? center + (Math.sign(offset) * across) / 2 : coordinate;
    const shift = row - coordinate;

    const x = vertical ? p.x : p.x + shift;
    const y = vertical ? p.y + shift : p.y;
    const pose = placement(part).multiply(new Matrix4().makeTranslation(x, -y, 0));

    const station = Math.round((2 * (row - center)) / pitch);

    const nominal = pitch * pinFraction;
    const width = pad.drill > 0 ? Math.min(nominal, pad.drill * Math.SQRT1_2) : nominal;

    return { part, pad, pose, width, rise, reach: 0, row: station };
  });
};

const bentPins = (part: Part, body: NonNullable<ReturnType<typeof packageBody>>, pitch: number) => {
  const opening = body.opening ?? 1;
  const horizontal = body.axis === 0;
  const center = horizontal ? (body.offsetX ?? 0) : body.offset;
  const length = horizontal ? body.width : body.height;
  const alongX = opening > 0 ? 0 : Math.PI;
  const angle = horizontal ? alongX : (-opening * Math.PI) / 2;
  const rotation = new Matrix4().makeRotationZ(angle);
  const positions = part.pads.map((pad) => ({ pad, ...local(pad, part, radians(part.angle)) }));
  const distances = positions.map((p) => opening * (center - (horizontal ? p.x : p.y)));
  const nearest = Math.min(...distances);
  const tip = body.kind === 'header' ? length / 2 + pitch * projection : -length / 2;

  return positions.map((p, index) => {
    const pad = p.pad;
    const distance = distances[index] ?? nearest;
    const row = Math.round((distance - nearest) / pitch);
    const rise = pitch * (row + rowOffset);
    const reach = distance + tip;
    const width = Math.min(pitch * pinFraction, pad.drill * Math.SQRT1_2);

    const pose = placement(part)
      .multiply(new Matrix4().makeTranslation(p.x, -p.y, 0))
      .multiply(rotation);

    return { part, pad, pose, width, rise, reach, row };
  });
};

const span = (values: number[]) => Math.max(...values) - Math.min(...values);

const tabSpan = (part: Part, pad: Pad, vertical: boolean) => {
  const fill = 0.78;

  if (!pad.slot || pad.slot.length === 0) {
    return pad.drill * fill;
  }

  const points = pad.slot.map((q) => local(q, pad, radians(part.angle)));
  const across = span(points.map((p) => (vertical ? p.x : p.y)));
  const tolerance = 0.01;
  const along = span(points.map((p) => (vertical ? p.y : p.x)));

  return (across > pad.drill + tolerance ? pad.drill : along) * fill;
};

const stampedPins = (part: Part, body: NonNullable<ReturnType<typeof packageBody>>): Pin[] => {
  const inline = body.evidence === 'inline-rows';
  const vertical = inline ? body.axis === 0 : body.axis === 1;
  const center = vertical ? (body.offsetX ?? 0) : body.offset;
  const limit = (vertical ? body.width : body.height) / 2;
  const sheet = 0.32;
  const clearance = 0.45;

  const holes = part.pads.filter((pad) => pad.drill > 0);

  const tabs = inline
    ? holes
    : holes.filter(
        (pad) =>
          pad.slot !== undefined || /^(?:0|SH(?:IELD)?\d*|MP\d*|S\d+|TAB\d*)$/iu.test(pad.number),
      );

  return tabs.map((pad) => {
    const p = local(pad, part, radians(part.angle));
    const along = vertical ? p.x : p.y;
    const width = Math.min(sheet, clearance * pad.drill);
    const breadth = tabSpan(part, pad, vertical);
    const rotation = vertical ? 0 : -Math.PI / 2;
    const angle = along < center ? rotation : rotation + Math.PI;

    const pose = placement(part)
      .multiply(new Matrix4().makeTranslation(p.x, -p.y, 0))
      .multiply(new Matrix4().makeRotationZ(angle));

    // The lower edge of a bevelled or rounded port recedes from the tab.
    const curved = ['type-a-shell', 'type-c-shell', 'micro-b-shell'].includes(body.evidence ?? '');
    const rise = inline || curved ? bodyDepth(body) / 2 : width;
    const reach = Math.max(width / 2, Math.abs(along - center) - limit + width / 2);

    const row = inline ? Math.sign(along - center) : 0;

    return { part, pad, pose, width, breadth, rise, reach, row, tinned: true };
  });
};

/** Stand the legs of a chip in the mouths of its socket, on top of the pins of the socket. */
const socketedPins = (
  part: Part,
  body: NonNullable<ReturnType<typeof packageBody>>,
  pitch: number,
  floor: number,
): Pin[] => {
  const vertical = body.axis === 0;
  const center = vertical ? (body.offsetX ?? 0) : body.offset;
  const limit = (vertical ? body.width : body.height) / 2;
  const mouth = (body.spacing ?? 0) / 2;
  const width = 0.32;

  return part.pads.map((pad) => {
    const p = local(pad, part, radians(part.angle));
    const from = vertical ? p.x : p.y;
    const row = Math.sign(from - center);
    const along = center + row * mouth;
    const at = vertical ? { x: along, y: p.y } : { x: p.x, y: along };
    const outward = vertical ? 0 : -Math.PI / 2;
    const turn = row < 0 ? outward : outward + Math.PI;

    const pose = placement(part)
      .multiply(new Matrix4().makeTranslation(at.x, -at.y, floor))
      .multiply(new Matrix4().makeRotationZ(turn));

    const rise = elevation(body) + bodyDepth(body) / 2 - floor;
    const reach = mouth - limit + width / 2;

    return { part, pad, pose, width, breadth: pitch * pinFraction, rise, reach, row, tinned: true };
  });
};

const wirePins = (
  part: Part,
  body: NonNullable<ReturnType<typeof packageBody>>,
  neighbours: readonly Part[],
): Pin[] =>
  estimatedWires(part, neighbours).map(({ pad, hole, wall, toward, reach, width }) => {
    const pose = placement(part)
      .multiply(new Matrix4().makeTranslation(hole.x, -hole.y, 0))
      .multiply(new Matrix4().makeRotationZ(Math.atan2(-toward.y, toward.x)));

    const rise = Math.max(width, bodyDepth(body) / 2);

    return { part, pad, pose, width, rise, reach, row: wall, tinned: true, wire: true };
  });

/** Name the neighbours that a lead must not cross. Without them, a crossing lead counts as drawn. */
export const headerPins = (part: Part, neighbours: readonly Part[] = []): Pin[] => {
  const body = packageBody(part);

  if (!body || part.models.length > 0) {
    return [];
  }

  if (body.pitch === undefined) {
    return wirePins(part, body, neighbours);
  }

  if (
    ['vertical-grid', 'shrouded-grid', 'top-entry', 'raised-board'].includes(body.evidence ?? '')
  ) {
    return uprightPins(part, body, body.pitch);
  }

  const socket = chipSocket(part);

  if (socket) {
    const [pin] = headerPins(socket);

    return socketedPins(part, body, body.pitch, pin?.rise ?? 0);
  }

  if (body.evidence === 'inline-rows') {
    return stampedPins(part, body);
  }

  if (body.evidence !== 'bent-rows') {
    return [];
  }

  return bentPins(part, body, body.pitch);
};

const metalFor = (part: Part, neighbours: readonly Part[]) => {
  const body = packageBody(part);

  return body && shielded(body) && part.models.length === 0
    ? stampedPins(part, body)
    : headerPins(part, neighbours);
};

/** Outline a pin where its solder meets it, around its own axis. */
const sectionOf = ({ width, breadth = width, pose }: Pick<Pin, 'width' | 'breadth' | 'pose'>) => {
  const overlap = 0.03;
  const origin = new Vector2();
  // Let the meniscus overlap the rounded shank slightly, even at its corners.
  const x = width / 2 - overlap * width;
  const y = breadth / 2 - overlap * width;
  const r = width * bevelFraction;
  const angle = Math.atan2(pose.elements[1], pose.elements[0]);

  const loop = [
    new Vector2(x, y - r),
    new Vector2(x - r, y),
    new Vector2(r - x, y),
    new Vector2(-x, y - r),
    new Vector2(-x, r - y),
    new Vector2(r - x, -y),
    new Vector2(x - r, -y),
    new Vector2(x, r - y),
  ];

  return loop.map((p) => p.rotateAround(origin, angle));
};

const tailPin = ({ part, pad, center, bore, width, breadth, turn }: Tail): Pin => {
  const pose = new Matrix4()
    .makeRotationZ(Math.PI / 2 - turn)
    .setPosition(new Vector3(center.x, -center.y, 0));

  return {
    part,
    pad,
    pose,
    width,
    breadth,
    rise: tailLength,
    reach: 0,
    row: 0,
    tinned: true,
    bore,
    wire: true,
  };
};

/** Outline a tail where its solder meets it, around the origin of its pad. */
export const tailSection = (tail: Tail): Vector2[] => {
  const { center, pad } = tail;
  const shift = new Vector2(center.x - pad.x, pad.y - center.y);

  return sectionOf(tailPin(tail)).map((point) => point.add(shift));
};

// The rounded solder above takes no probe, so this plug names the contact between lead and ring.
const plug = ({ width, length }: Tail['bore']) => {
  const radius = width / 2;
  const reach = Math.max(0, length / 2 - radius);
  const depth = 0.01;
  const shape = new Shape();

  shape.absarc(0, reach, radius, 0, Math.PI, false);
  shape.absarc(0, -reach, radius, Math.PI, 2 * Math.PI, false);
  shape.closePath();

  return new ExtrudeGeometry(shape, { depth, bevelEnabled: false });
};

export const pinSections = (part: Part, neighbours: readonly Part[]): Map<Pad, Vector2[]> => {
  const sections = new Map<Pad, Vector2[]>();

  for (const pin of metalFor(part, neighbours)) {
    const { pad, width } = pin;
    const simple = !pad.exposed && pad.outline.length === 1;

    if (pad.drill <= 0 || width <= 0 || !simple) {
      continue;
    }

    sections.set(pad, sectionOf(pin));
  }

  return sections;
};

export const headerMetal = (
  parts: readonly Part[],
  tails: readonly Tail[] = [],
): {
  mesh: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  parts: Part[];
  pads: (Pad | undefined)[];
}[] => {
  const seatedMetal = parts.flatMap((part) => {
    const socket = chipSocket(part);
    const pins = socket ? metalFor(socket, parts).map((pin) => Object.assign(pin, { part })) : [];

    return [...metalFor(part, parts), ...pins];
  });

  const metal = [...seatedMetal, ...tails.map(tailPin)];

  const groups = Map.groupBy(metal, ({ width, breadth, rise, reach, tinned, bore }) =>
    JSON.stringify([width, breadth, rise, reach, tinned, bore]),
  );

  const batches = [];

  for (const pins of groups.values()) {
    const first = pins[0];

    if (!first) {
      continue;
    }

    const { width, breadth = width, rise, reach } = first;
    const radius = width * bevelFraction;

    const upright = new RoundedBoxGeometry(width, breadth, rise, 1, radius).translate(
      0,
      0,
      rise / 2,
    );

    const arm = new RoundedBoxGeometry(reach + width / 2, breadth, width, 1, radius).translate(
      (reach - width / 2) / 2,
      0,
      rise,
    );

    const post = reach === 0 ? upright : mergeGeometries([upright, arm]);
    const geometry = first.bore ? mergeGeometries([post, plug(first.bore)]) : post;

    const color = first.tinned === true ? '#b8b9b8' : '#c6b789';

    const material = new MeshStandardMaterial({
      color,
      roughness: 0.33,
      metalness: 0.8,
    });

    const mesh = new InstancedMesh(geometry, material, pins.length);

    mesh.castShadow = true;
    mesh.receiveShadow = true;
    pins.forEach((pin, index) => mesh.setMatrixAt(index, pin.pose));

    batches.push({
      mesh,
      parts: pins.map((pin) => pin.part),
      pads: pins.map((pin) => (pin.wire === true ? pin.pad : undefined)),
    });
  }

  return batches;
};
