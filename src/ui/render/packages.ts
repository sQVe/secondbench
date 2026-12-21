import type { Part } from '../../core/board.ts';

interface Body {
  readonly kind: string;
  readonly lead?: 'socket' | 'fine';
  readonly width: number;
  readonly height: number;
  readonly offset: number;
  readonly core: number;
}

export const heights: Record<string, number> = {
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

export const packageBody = (part: Part): Body | null => {
  if (!part.mounted) {
    return null;
  }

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
