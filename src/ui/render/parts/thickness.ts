import type { Part } from '../../../core/board.ts';
import { drilledHeight } from './drilledHeights.ts';
import { surfaceCan } from './terminations.ts';

type Fit = NonNullable<Part['fit']>;
type Size = Required<Pick<Fit, 'width' | 'height' | 'depth'>>;

export const buttonTravel = 0.4;

// A layout normally has no Z coordinates. Scale the moulding from its measured
// seat, within the range of its package family. A supplied depth always wins.
const layers = {
  resistor: { ratio: 0.6, max: 0.48 },
  capacitor: { ratio: 0.95, max: 2.45 },
  inductor: { ratio: 0.52, max: 10 },
  led: { ratio: 0.8, max: 1.15 },
  array: { ratio: 0.36, max: 0.5 },
  switch: { ratio: 0.68, max: 6.5 },
  diode: { ratio: 0.7, max: 1.12 },
};

const moulding = (fit: Fit, family: keyof typeof layers) => {
  const { ratio, max } = layers[family];
  const minimum = 0.12;
  const span = Math.min(fit.width, fit.height);

  return Math.min(max, Math.max(minimum, span * ratio));
};

const nominal = { plcc: 1.7, dip: 3.6, qfn: 0.8, tab: 1.5, lqfp: 1.45, so: 1.75 };

const ledDepth = (fit: Fit, name: string) => {
  const fourPin = fit.evidence === 'four-lands' && /(?:^|_)PLCC-?4(?:_|$)/iu.test(name);

  if (fit.evidence === 'paired-array' || fourPin) {
    return nominal.plcc;
  }

  return fit.evidence === 'fabrication' ? moulding(fit, 'led') : undefined;
};

const matchesDrawing = (fit: Fit, size: Size) => {
  const { width, height, depth } = size;
  const minimum = 0.1;
  const maximum = 30;
  const tolerance = 0.05;
  const limit = Math.min(maximum, 2 * Math.max(width, height));

  if (depth > limit || Math.min(width, height, depth) < minimum) {
    return false;
  }

  const fits = (x: number, y: number) =>
    Math.abs(fit.width / x - 1) <= tolerance && Math.abs(fit.height / y - 1) <= tolerance;

  return fits(width, height) || fits(height, width);
};

// The last two digits of a moulded case code are its height in tenths of a millimetre.
const codedDepth = (fit: Fit, code: string) => {
  const tenths = 10;
  const digits = /^(\d{2})(\d{2})-(\d{2})$/u.exec(code)?.slice(1).map(Number);
  const [width = 0, height = 0, depth = 0] = digits?.map((n) => n / tenths) ?? [];

  return fit.kind === 'capacitor' && matchesDrawing(fit, { width, height, depth })
    ? depth
    : undefined;
};

const mouldedDepth = (fit: Fit, name: string) =>
  codedDepth(fit, /(?:^|_)EIA-(\d{4}-\d{2})(?!\d)/iu.exec(name)?.[1] ?? '');

// The usual tantalum cases A to D, as in KiCad's 3D models.
const tantalumCases = ['3216-18', '3528-21', '6032-28', '7343-31'];

const tantalumDepth = (fit: Fit, name: string) =>
  /tant|(?:^|_)EIA-/iu.test(name)
    ? tantalumCases.map((code) => codedDepth(fit, code)).find((depth) => depth !== undefined)
    : undefined;

const layered = (fit: Fit, name: string) => {
  switch (fit.kind) {
    case 'switch':
      return fit.opening === undefined ? moulding(fit, 'switch') : undefined;
    case 'led':
      return ledDepth(fit, name);
    case 'array':
      return moulding(fit, 'array');
    case 'inductor':
      return moulding(fit, 'inductor');
    case 'capacitor':
      return fit.evidence === 'fabrication' ? moulding(fit, 'capacitor') : tantalumDepth(fit, name);
    case 'resistor':
      return fit.evidence === 'fabrication' ? moulding(fit, 'resistor') : undefined;
    default:
      return undefined;
  }
};

const describedSize = (fit: Fit, layout: Part['layout']) => {
  if (!layout || layout.fabrication.length === 0) {
    return undefined;
  }

  // An envelope may include clearances, and a connector's mating height can span both halves.
  return ['neutral', 'flex', 'socket', 'header', 'plug'].includes(fit.kind)
    ? undefined
    : layout.bodySizeMm;
};

const dimensioned = (fit: Fit, name: string, layout: Part['layout']) => {
  const sizes =
    /(?:^|[_-])(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)(?:x|mm_H)(\d{1,2}(?:\.\d+)?)mm(?=$|[_-])/giu;

  const [size, other] = name.matchAll(sizes);
  const named = size && { width: Number(size[1]), height: Number(size[2]), depth: Number(size[3]) };
  const described = describedSize(fit, layout);
  const inconsistent = named && !matchesDrawing(fit, named);

  if (other || inconsistent === true) {
    return undefined;
  }

  if (!described) {
    return named?.depth;
  }

  const conflict = named !== undefined && named.depth !== described.depth;

  return !conflict && matchesDrawing(fit, described) ? described.depth : undefined;
};

const leaded = (fit: Fit, name: string) => {
  switch (fit.evidence) {
    case 'diode-frame':
      return moulding(fit, 'diode');
    case 'power-tab':
      return nominal.tab;
    case 'perimeter-rows':
      return /^LQFP-?\d/iu.test(name) ? nominal.lqfp : undefined;
    case 'opposing-rows':
      return /^(?:SSOP|SOIC)-?\d/iu.test(name) ? nominal.so : undefined;
    default:
      return undefined;
  }
};

const packaged = (fit: Fit, name: string) => {
  const drilled = fit.evidence === 'drilled-fab' || fit.evidence === 'inline-rows';

  if (fit.kind === 'through' && drilled && /^DIP(?:-\d+_|\d+P)/iu.test(name)) {
    return nominal.dip;
  }

  if (fit.kind === 'leadless' && /^(?:[WV]?QFN|DFN)-\d+/iu.test(name)) {
    return nominal.qfn;
  }

  return fit.kind === 'chip' ? leaded(fit, name) : undefined;
};

export const estimateDepth = (fit: Fit, part: Part): Fit & { statedHeight?: number } => {
  if (fit.depth !== undefined) {
    return fit;
  }

  const name = part.package.slice(part.package.lastIndexOf(':') + 1);
  const coded = surfaceCan(fit, name)?.depth ?? mouldedDepth(fit, name);
  const statedHeight = coded ?? dimensioned(fit, name, part.layout);
  const travel = fit.kind === 'switch' && fit.opening === undefined ? buttonTravel : 0;
  const minimum = 0.1;

  if (statedHeight !== undefined && statedHeight >= minimum + travel) {
    return { ...fit, depth: statedHeight - travel, statedHeight };
  }

  const depth = layered(fit, name) ?? packaged(fit, name) ?? drilledHeight(fit, name);

  return depth === undefined ? fit : { ...fit, depth };
};
