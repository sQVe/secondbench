import { Color } from 'three';

import type { Board } from '../../../core/board.ts';

const masks: Record<string, string> = {
  red: '#d32e26',
  green: '#218264',
  blue: '#2163a2',
  black: '#39393d',
  white: '#ebe8df',
  purple: '#764995',
  yellow: '#e9bc38',
};

const ink: Record<string, string> = { ...masks, white: '#fff7ed', black: '#201f1d' };

const declared = (value: string | undefined, colors: Record<string, string>) => {
  if (value === undefined) {
    return undefined;
  }

  if (/^#[a-f\d]{6}(?:[a-f\d]{2})?$/iu.test(value)) {
    const rgbLength = 7;

    return value.slice(0, rgbLength);
  }

  const name = value.toLowerCase();

  return Object.hasOwn(colors, name) ? colors[name] : undefined;
};

const shade = (color: string, amount: number) =>
  '#' + new Color(color).multiplyScalar(amount).getHexString();

export const coating = (
  board: Board,
): {
  mask: string;
  trace: string;
  silk: string;
  rim: string;
  bore: string;
  metal: string;
  gold: boolean;
  description: string;
} => {
  const finish = board.finish ?? {};
  const mask = declared(finish.mask, masks);
  const silk = declared(finish.silk, ink);
  const trace = mask ?? '#218264';
  const base = 0.61;
  const dark = 0.18;
  const edge = 0.78;
  const gold = /ENIG|ENEPIG|gold/iu.test(finish.metal ?? '');

  const description = [
    mask !== undefined ? finish.mask + ' mask' : 'Estimated green mask',
    silk !== undefined ? finish.silk + ' silk' : 'Estimated white silk',
    finish.metal ?? 'Estimated tin finish',
  ].join(' · ');

  return {
    mask: shade(trace, base),
    trace,
    silk: silk ?? '#fff7ed',
    rim: shade(trace, edge),
    bore: shade(trace, dark),
    metal: gold ? '#deb155' : '#b5bab7',
    gold,
    description,
  };
};
