import type { Part } from '../../../core/board.ts';

type Fit = NonNullable<Part['fit']>;

type Line = NonNullable<Part['layout']>['fabrication'][number];

// Each inch code of a chip with the metric code of the same case.
const chips: Record<string, string> = {
  '01005': '0402',
  '0201': '0603',
  '0402': '1005',
  '0603': '1608',
  '0612': '1632',
  '0805': '2012',
  '0806': '2016',
  '1008': '2520',
  '1206': '3216',
  '1210': '3225',
  '1806': '4516',
  '1812': '4532',
  '2010': '5025',
  '2512': '6332',
};

const inchSizes = new Set(Object.keys(chips));
const metricSizes = new Set(Object.values(chips));

const ceramicChips: Record<string, string> = {
  ...chips,
  '0504': '1310',
  '1808': '4520',
  '1825': '4564',
  '2220': '5750',
  '2225': '5664',
};

// Shortened from a breadth of 10.2 mm, so this metric code means nothing without its inch code.
const longestChip = { inch: '3640', metric: '9110' };

const split = 2;

const sizeOf = (code: string, scale: number) => ({
  length: Number(code.slice(0, split)) * scale,
  breadth: Number(code.slice(split)) * scale,
});

const scales = { inch: 0.254, metric: 0.1 };
const metric = (code: string) => sizeOf(code, scales.metric);
// The 01005 code has an extra digit and drops the leading zeros of its size.
const inch = (code: string) => (code === '01005' ? metric('0402') : sizeOf(code, scales.inch));

const caseSpan = (fit: Fit) =>
  fit.axis === 1
    ? { length: fit.height, breadth: fit.width }
    : { length: fit.width, breadth: fit.height };

const sized = (fit: Fit, chip: { length: number; breadth: number }) => {
  const { length, breadth } = caseSpan(fit);
  const tolerance = 0.3;

  return (
    Math.abs(length / chip.length - 1) <= tolerance &&
    Math.abs(breadth / chip.breadth - 1) <= tolerance
  );
};

const metricTag = /(?:^|_)(\d{4})Metric(?=$|_)/iu;

// Read a size without its unit in inches. Series of moulded parts use the same digits in metric.
const chipSizes = (name: string, inchCode: string | undefined) => {
  const tag = metricTag.exec(name)?.[1];
  const sizes = inchCode === undefined ? [] : [inch(inchCode)];

  return tag === undefined ? sizes : [...sizes, metric(tag)];
};

const looseSize = /(?:^|_)(?:[CL][_-]?)?(\d{4,5})[A-Z]{0,2}(?=$|_)/iu;

const closedBlock = (line: Line) => {
  const corners = 5;
  const first = line.at(0);
  const last = line.at(-1);

  return line.length === corners && first?.x === last?.x && first?.y === last?.y;
};

const terminalSide = (fit: Fit, line: Line) => {
  const vertical = fit.axis === 1;
  const { length, breadth } = caseSpan(fit);
  const center = vertical ? fit.offset : fit.offsetX;
  const tolerance = 0.06;
  const share = { least: 0.05, most: 0.4 };
  const along = line.map((p) => (vertical ? p.y : p.x) - center);
  const across = line.map((p) => (vertical ? p.x : p.y));
  const start = Math.min(...along);
  const end = Math.max(...along);
  const width = Math.max(...across) - Math.min(...across);
  const outer = Math.max(Math.abs(start), Math.abs(end));
  const reachesEnd = Math.abs(outer - length / 2) <= tolerance;
  const fillsEnd = Math.abs(width - breadth) <= tolerance;
  const covered = (end - start) / length;
  const short = covered >= share.least && covered <= share.most;
  const atEnd = start * end > 0 && reachesEnd;

  return atEnd && fillsEnd && short ? Math.sign(start) : 0;
};

// A short closed block across each end shows the terminals. Two halves of a case do not.
const drawnEnds = (fit: Fit, part: Part) => {
  const blocks = part.layout?.fabrication.filter(closedBlock) ?? [];
  const sides = new Set(blocks.map((line) => terminalSide(fit, line)));

  return sides.has(-1) && sides.has(1);
};

const ipcChip = /^(?:CAPC|INDC)(\d{4})X/iu;

const chipInductor = (fit: Fit, part: Part, name: string) => {
  const [, code = '', unit] =
    /^_*(?:(?:[CLR]|FB)[_-]?)?(\d{4,5})(Metric)?(?=$|_)/iu.exec(name) ?? [];

  const agrees = (size: string) => chipSizes(name, size).every((chip) => sized(fit, chip));

  if (unit !== undefined) {
    return metricSizes.has(code) && sized(fit, metric(code));
  }

  if (inchSizes.has(code)) {
    return agrees(code);
  }

  const printed = looseSize.exec(name)?.[1] ?? '';

  return inchSizes.has(printed) && drawnEnds(fit, part) && agrees(printed);
};

// A library name or a value can hold any words. There only a stated technology speaks against a chip.
const otherTechnology =
  /tantal|niob|polym|(?<!(?<![a-z])(?:non|un)[\s_-]*)polari[sz]|alumin|electrolyt|film|mou?ld|trimm|super-?cap|(?<![a-z])(?:tant|alum|elec(?!tr)|(?:c(?:ap)?[_-]?p(?:ol)?|tan?|nbo|(?<!(?<![a-z])non[\s_-]*)pol|poly|al|pet|pen|pps?|mica|trim|edlc)(?![a-z]))/iu;

// The best-known tantalum series. Their part numbers name no technology. Many other parts start with
// TPS, so that series needs its case, capacitance and voltage codes too.
const tantalumSeries =
  /(?<![a-z\d])(?:(?:taj|tcj|t(?:49|5[1-5])\d|[25]9[2-5]d)(?![a-z]{2})|tps[a-z]\d{3}[jkm]\d{3})/iu;

const ceramicName =
  /^(?:_*|(?:[a-z]+[_-]+)+(?=C))(?:(?:C(?:APC?)?|R(?:ESC?)?)[_-]?)?(?<code>\d{4,5})(?:(?<unit>Metric)|[a-z]{0,2})(?<notes>(?:[_-].*)?)$/iu;

const ceramicIpcName = /^(?:CAP|RES)(?<unit>C)(?<code>\d{4})X\d{2,3}[LMN]?(?<notes>(?:[_-].*)?)$/iu;

const leadedTechnology = /tantal|polym|electrolyt|(?<![a-z])(?:tant?|cp)(?![a-z])/iu;

// In a value, this word can be a part of the name of a maker.
const leadedName = /(?<![a-z])elec(?![a-z])/iu;

// A dielectric of a ceramic block, another bare type, or a word that denies the type beside it.
const bareTechnology =
  /ceram|mlcc|film|[xyz][4-9][glpr-v]|c[0o]g|np[0o]|u2j|(?<![a-z])(?:not|non(?![\s_-]*polar)|no(?![a-z]))/iu;

/**
 * Tell whether the name or the value of a capacitor states a case with leads. If another word there
 * speaks for a bare block, the two disagree and neither counts.
 */
export const statesLeads = (part: Part): boolean => {
  const name = part.package.slice(part.package.lastIndexOf(':') + 1);

  const texts = [part.package, part.value];

  const stated =
    leadedName.test(name) ||
    [name, part.value].some((text) => leadedTechnology.test(text) || tantalumSeries.test(text));

  return stated && !texts.some((text) => bareTechnology.test(text));
};

// Pad sizes, assembly notes, density levels and short process tags do not change the part.
const chipNote =
  /^(?:Pad\d+(?:\.\d+)?x\d+(?:\.\d+)?mm|HandSolder(?:ing)?|NoSilk|[LMN]|\d+MIL|[a-z]{2,3})$/iu;

const chipWithMetric = (code: string) =>
  Object.keys(ceramicChips).find((size) => ceramicChips[size] === code);

const ceramicCode = (name: string) => {
  const found = (ceramicIpcName.exec(name) ?? ceramicName.exec(name))?.groups;
  const { code = '', unit, notes = '' } = found ?? {};
  const size = unit === undefined ? code : chipWithMetric(code);

  if (size === undefined) {
    return undefined;
  }

  const paired = size === longestChip.inch ? longestChip.metric : ceramicChips[size];

  return paired === undefined ? undefined : { size, paired, notes };
};

/**
 * The size of a ceramic chip, if the name is that size and nothing else. An unknown word or a second
 * size can mean a moulded or wound part with the same lands, so neither is ignored. A chip resistor
 * of that size has the same lands, so its footprint can hold the capacitor.
 */
export const ceramicChip = (qualified: string): { length: number; breadth: number } | undefined => {
  const chip = ceramicCode(qualified.slice(qualified.lastIndexOf(':') + 1));

  if (chip === undefined || otherTechnology.test(qualified)) {
    return undefined;
  }

  const sameSize = new Set([chip.size, chip.paired, chip.paired + 'metric']);
  const words = chip.notes.split(/[_-]+/u).filter((word) => word !== '');
  const plain = words.every((word) => sameSize.has(word.toLowerCase()) || chipNote.test(word));

  return plain ? inch(chip.size) : undefined;
};

/**
 * Moulded, wound and canned parts can have lands as wide as a chip's, with no metal on top. Only a
 * recognized chip gets terminals that wrap over its ends.
 */
export const wrapsEnds = (fit: Fit, part: Part): boolean => {
  if (fit.kind === 'capacitor') {
    const chip = ceramicChip(part.package);

    const other = otherTechnology.test(part.value) || tantalumSeries.test(part.value);

    return chip !== undefined && !other && sized(fit, chip);
  }

  if (fit.kind !== 'inductor') {
    return true;
  }

  const name = part.package.slice(part.package.lastIndexOf(':') + 1);
  const ipc = ipcChip.exec(name)?.[1];

  return ipc === undefined
    ? chipInductor(fit, part, name)
    : metricSizes.has(ipc) && sized(fit, metric(ipc));
};

/** The can stands on a square base up to a millimetre wider than its diameter. */
export const surfaceCan = (
  fit: Pick<Fit, 'kind' | 'width' | 'height'>,
  name: string,
): { width: number; depth: number } | undefined => {
  const [, diameter, height] =
    /(?:^|_)Elec_(\d{1,2}(?:\.\d+)?)x(\d{1,2}(?:\.\d+)?)(?=$|_)/iu.exec(name) ?? [];

  const width = Number(diameter);
  const depth = Number(height);
  const margin = 1.05;
  const spans = [fit.width - width, fit.height - width];

  const seated = spans.every((extra) => extra >= 0 && extra <= margin);

  const upright = depth >= 1 && depth <= width * 2;

  return fit.kind === 'capacitor' && seated && upright ? { width, depth } : undefined;
};
