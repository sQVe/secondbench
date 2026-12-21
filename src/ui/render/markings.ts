import type { Board, Part } from '../../core/board.ts';
import { packageBody, isSod323, isSot23Triple } from './packages.ts';

type Mark = Board['markings'][number];
const multipliers: Record<string, number> = { R: 1, k: 1000, K: 1000, M: 1000000 };
const radix = 10;
const limit = 9;

const resistorCode = (value: string) => {
  const match = /^(\d+)(?:\.(\d+))?([RkKM]?)(\d*)$/u.exec(value);

  if (!match) {
    return undefined;
  }

  const [, whole, decimal, unit = '', fraction] = match;

  if (decimal !== undefined && fraction !== '') {
    return undefined;
  }

  const ohms = Number(whole + '.' + (decimal ?? fraction)) * (multipliers[unit] ?? 1);

  if (ohms === 0) {
    return '000';
  }

  if (ohms < radix || !Number.isSafeInteger(ohms)) {
    return undefined;
  }

  const exponent = Math.floor(Math.log10(ohms)) - 1;
  const significant = ohms / radix ** exponent;

  return Number.isInteger(significant) && exponent <= limit
    ? String(significant) + String(exponent)
    : undefined;
};

// Package codes are estimates because a value alone cannot identify the fitted production lot.
// Fairchild BSS138, Package Marking, and Nexperia PMEG4005EJ, table 4.
const deviceCode = (part: Part) => {
  const value = part.value.toUpperCase();

  if (value === 'BSS138' && isSot23Triple(part)) {
    return 'SS';
  }

  if (value === 'PMEG4005EJ' && isSod323(part)) {
    return 'CE';
  }

  if (/^(?:U|IC|Q)\d/u.test(part.reference) && /^[A-Z]{1,4}\d[A-Z0-9]{1,5}$/u.test(value)) {
    return value;
  }

  return undefined;
};

export const estimatedMark = (part: Part, back: boolean): Mark | undefined => {
  const body = packageBody(part);

  if (!body) {
    return undefined;
  }

  const minimum = 1.6;
  const vertical = 90;
  let text;

  if (body.kind === 'resistor' && body.width >= minimum) {
    text = resistorCode(part.value);
  }

  if (body.kind === 'chip') {
    text = deviceCode(part);
  }

  if (text === undefined) {
    return undefined;
  }

  const rotation = body.height > body.width ? -vertical : 0;

  return { reference: part.reference, text, angle: (rotation - part.angle) * (back ? -1 : 1) };
};

export const markedBoard = (board: Board, back: boolean): Board => {
  const markings = [...board.markings];
  const observed = new Set(markings.map((mark) => mark.reference));

  for (const part of board.parts) {
    if (observed.has(part.reference)) {
      continue;
    }

    const mark = estimatedMark(part, back);

    if (mark) {
      markings.push(mark);
    }
  }

  return { ...board, markings };
};

export const printKey = (part: Part, mark: Mark | undefined, back: boolean): string => {
  if (!mark) {
    return part.package;
  }

  if (mark.pinOne !== undefined) {
    return part.reference;
  }

  const angle = part.angle + (back ? -mark.angle : mark.angle);

  return JSON.stringify([part.package, mark.text, angle]);
};
