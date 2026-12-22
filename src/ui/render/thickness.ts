import type { Part } from '../../core/board.ts';

type Fit = NonNullable<Part['fit']>;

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
    case 'resistor':
    case 'capacitor':
      return fit.evidence === 'fabrication' ? moulding(fit, fit.kind) : undefined;
    default:
      return undefined;
  }
};

const dimensioned = (fit: Fit, name: string) => {
  const sizes =
    /(?:^|[_-])(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)(?:x|mm_H)(\d{1,2}(?:\.\d+)?)mm(?=$|[_-])/giu;

  const [size, other] = name.matchAll(sizes);

  if (!size || other) {
    return undefined;
  }

  const width = Number(size[1]);
  const length = Number(size[2]);
  const height = Number(size[3]);
  const minimum = 0.1;
  const maximum = 30;
  const tolerance = 0.05;

  if (height < minimum || height > maximum || Math.min(width, length) < minimum) {
    return undefined;
  }

  const fits = (x: number, y: number) =>
    Math.abs(fit.width / x - 1) <= tolerance && Math.abs(fit.height / y - 1) <= tolerance;

  return fits(width, length) || fits(length, width) ? height : undefined;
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

  if (fit.kind === 'through' && drilled && /^DIP-\d+_/iu.test(name)) {
    return nominal.dip;
  }

  if (fit.kind === 'leadless' && /^(?:[WV]?QFN|DFN)-\d+/iu.test(name)) {
    return nominal.qfn;
  }

  return fit.kind === 'chip' ? leaded(fit, name) : undefined;
};

export const estimateDepth = (fit: Fit, qualified: string): Fit => {
  if (fit.depth !== undefined) {
    return fit;
  }

  const name = qualified.slice(qualified.lastIndexOf(':') + 1);
  const depth = dimensioned(fit, name) ?? layered(fit, name) ?? packaged(fit, name);

  return depth === undefined ? fit : { ...fit, depth };
};
