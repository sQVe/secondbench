import type { Part } from '../../core/board.ts';

interface Body {
  readonly kind: string;
  readonly lead?: 'socket' | 'fine';
  readonly width: number;
  readonly height: number;
  readonly offset: number;
  readonly core: number;
  readonly offsetX?: number;
  readonly evidence?: string;
  readonly axis?: number;
  readonly pitch?: number;
  readonly opening?: number;
}

const heights: Record<string, number> = {
  flex: 0.28,
  neutral: 0.7,
  through: 2,
  crystal: 0.85,
  switch: 0.7,
  inductor: 0.8,
  sensor: 2.5,
  socket: 2.9,
  chip: 1.04,
  leadless: 0.93,
  capacitor: 0.56,
  resistor: 0.42,
  led: 0.55,
};

export const capOverlap = 0.03;

export const gap = 0.035;

const passiveSizes: Record<string, { width: number; height: number }> = {
  '0402': { width: 1, height: 0.5 },
  '0603': { width: 1.6, height: 0.8 },
  '0805': { width: 2, height: 1.25 },
  '1206': { width: 3.2, height: 1.6 },
};

const coreFraction = 0.65;

const qwiic: Body = {
  kind: 'socket',
  lead: 'socket',
  width: 5.9,
  height: 4.2,
  offset: 2.6,
  core: 0,
};

const packages: Record<string, Body> = {
  'SOT23-5': { kind: 'chip', width: 1.6, height: 2.9, offset: 0, core: 0 },
  'SOT-23-5': { kind: 'chip', width: 1.6, height: 2.9, offset: 0, core: 0 },
  'GM-X02': { kind: 'sensor', width: 5, height: 5, offset: 0, core: 0 },
  'JST_1x04_P1.0mm_Horizontal_SMD': qwiic,
  'JST_SMD_1.0mm-4_RA': qwiic,
};

const integratedCircuit = (name: string): Body | null => {
  const dimensions = /(TSSOP|VSSOP|LGA|QFN|SOIC)-\d+_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)mm/u.exec(name);

  if (!dimensions) {
    return null;
  }

  const width = Number(dimensions[2]);
  const height = Number(dimensions[3]);

  if (dimensions[1] === 'TSSOP' || dimensions[1] === 'VSSOP') {
    return { kind: 'chip', width, height, offset: 0, core: 0, lead: 'fine' };
  }

  const leadless = dimensions[1] === 'LGA' || dimensions[1] === 'QFN';
  const kind = leadless ? 'leadless' : 'chip';

  return { kind, width, height, offset: 0, core: 0 };
};

export const isSod323 = (part: Part): boolean =>
  /(?:^|:)(?:D_)?SOD-?323F?(?:_|$)/u.test(part.package);

export const isSot23Triple = (part: Part): boolean =>
  /(?:^|:)SOT-?23(?:-3)?(?:_|$)/u.test(part.package);

const measuredBody = (part: Part): Body | null =>
  part.estimatedBody ? { ...part.estimatedBody, kind: 'chip', core: 0, offset: 0 } : null;

const isSod123 = (part: Part): boolean =>
  part.pads.length === 2 && /(?:^|:)(?:D_)?SOD-?123(?:_|$)/u.test(part.package);

const namedBody = (part: Part): Body | null => {
  const name = part.package.slice(part.package.lastIndexOf(':') + 1);

  if (Object.hasOwn(packages, name)) {
    return packages[name] ?? null;
  }

  if (isSot23Triple(part)) {
    return { kind: 'chip', width: 1.4, height: 3, offset: 0, core: 0 };
  }

  if (isSod323(part)) {
    return { kind: 'chip', width: 1.7, height: 1.25, offset: 0, core: 0 };
  }

  if (isSod123(part)) {
    return { kind: 'chip', width: 2.675, height: 1.6, offset: 0, core: 0 };
  }

  const passive = /^(R|C|LED)_(\d{4})(?:_|$)/u.exec(name);

  if (passive) {
    const size = passiveSizes[passive[2] ?? ''];

    if (!size) {
      return null;
    }

    const { width, height } = size;
    const nonLed = passive[1] === 'C' ? 'capacitor' : 'resistor';
    const kind = passive[1] === 'LED' ? 'led' : nonLed;

    return { kind, width, height, offset: 0, core: width * coreFraction };
  }

  return integratedCircuit(name) ?? measuredBody(part);
};

const fittedBody = (fit: NonNullable<Part['fit']>, known: Body | null): Body => {
  if (fit.evidence === 'perimeter-rows') {
    return { ...fit, core: 0, lead: 'fine' };
  }

  if (known && fit.kind === 'neutral') {
    return { ...known, offsetX: fit.offsetX, offset: fit.offset };
  }

  if (known?.kind === 'chip' && fit.kind === 'chip') {
    return { ...known, ...fit };
  }

  if (fit.kind === 'socket') {
    return { ...fit, core: 0, lead: 'socket' };
  }

  const passive =
    fit.evidence !== 'four-lands' &&
    ['resistor', 'capacitor', 'inductor', 'led'].includes(fit.kind);

  const length = fit.axis === 1 ? fit.height : fit.width;

  return { ...fit, core: passive ? length * coreFraction : 0 };
};

export const coreSize = (body: Body): { width: number; height: number } =>
  body.axis === 1
    ? { width: body.width, height: body.core || body.height }
    : { width: body.core || body.width, height: body.height };

const withinClearance = (part: Part, body: Body): boolean => {
  const points = part.layout?.courtyard.flat() ?? [];
  const minimumCorners = 4;

  if (points.length < minimumCorners) {
    return true;
  }

  const tolerance = 0.01;

  const fits = (coordinates: number[], center: number, span: number) =>
    center - span / 2 >= Math.min(...coordinates) - tolerance &&
    center + span / 2 <= Math.max(...coordinates) + tolerance;

  return (
    fits(
      points.map((p) => p.x),
      body.offsetX ?? 0,
      body.width,
    ) &&
    fits(
      points.map((p) => p.y),
      body.offset,
      body.height,
    )
  );
};

const useModel = (part: Part, known: Body | null) => {
  const kind = part.fit?.kind;
  const partial = kind === 'flex' || kind === 'neutral';
  const preferModel = partial || known !== null;

  return part.models.length > 0 && preferModel && kind !== 'inductor';
};

const chooseBody = (part: Part): Body | null => {
  if (!part.mounted) {
    return null;
  }

  const known = namedBody(part);
  const fit = part.fit;

  if (useModel(part, known)) {
    return known;
  }

  if (part.layout && part.layout.role !== 'unknown') {
    return null;
  }

  const candidate = fit ? fittedBody(fit, known) : known;

  return candidate && withinClearance(part, candidate) ? candidate : null;
};

const lowProfileDepth = 0.8;

export const shielded = (body: Body): boolean =>
  body.evidence === 'shield-fab' || body.evidence === 'shield-tabs';

const buttonFraction = 0.31;

export const buttonRadius = (body: Body): number =>
  Math.min(body.width, body.height) * buttonFraction;

export const bodyDepth = (body: Body): number => {
  if (body.evidence === 'bent-rows' && body.pitch !== undefined) {
    return body.pitch * 2;
  }

  return body.kind === 'socket' && body.evidence === 'opposing-rows'
    ? lowProfileDepth
    : (heights[body.kind] ?? 1);
};

const bodies = new WeakMap<Part, Body | null>();

export const packageBody = (part: Part): Body | null => {
  const cached = bodies.get(part);

  if (cached !== undefined) {
    return cached;
  }

  const body = chooseBody(part);

  bodies.set(part, body);

  return body;
};
