import type { Part } from '../../../core/board.ts';

type Fit = NonNullable<Part['fit']>;
type Height = number | ((fit: Fit) => number | undefined);

const longest = (fit: Fit) => Math.max(fit.width, fit.height);

const shortest = (fit: Fit) => Math.min(fit.width, fit.height);

const filmHeights = [
  { length: 5, height: 7 },
  { length: 10, height: 8.5 },
  { length: 15, height: 10 },
  { length: 25, height: 15 },
  { length: 30, height: 20 },
  { length: 35, height: 26 },
  { length: 42, height: 44 },
];

const film = (fit: Fit) => filmHeights.find(({ length }) => longest(fit) <= length)?.height;

const domeHeights: Record<number, number> = { 3: 8.3, 4: 10, 5: 11.6, 8: 14, 10: 16.5 };

const dome = (fit: Fit) =>
  fit.evidence.endsWith('-round') ? domeHeights[Math.round(fit.width)] : undefined;

// A round disc is as high as it is long, but a box of that height would hide too much beside its upper corners.
const discShare = 0.7;

const disc = (fit: Fit) => discShare * longest(fit);

// Millimetres above the board, from KiCad's 3D models of each family. A lying axial part is as high as it is thick.
// A tab above the plastic of a transistor is left out, because it is much thinner.
const families: readonly { readonly name: RegExp; readonly height: Height }[] = [
  { name: /^(?:C|RV)_Disc_D/iu, height: disc },
  { name: /^C_Rect_L/iu, height: film },
  { name: /^(?:(?:R|CP?|L)_Axial|D_(?!TO-?\d)).*_Horizontal/iu, height: shortest },
  { name: /^LED[-_](?!.*Horizontal)/iu, height: dome },
  { name: /^Crystal_HC49-4H/iu, height: 4.1 },
  { name: /^Crystal_HC(?:18|49|50)(?:-U)?(?:-3Pin)?_Horizontal/iu, height: 4.7 },
  { name: /^Crystal_HC(?:18|49|50)(?:-U)?(?:-3Pin)?_Vertical/iu, height: 13.1 },
  { name: /^Oscillator_DIP-(?:8|14)(?!\d)/iu, height: 5.9 },
  { name: /^R_Array_SIP\d/iu, height: 5.3 },
  { name: /^TO-?92(?:[-_].*)?_Horizontal/iu, height: 3.8 },
  { name: /^TO-?92(?![\dA-Z])/iu, height: 7.3 },
  { name: /^TO-?92L(?![\dA-Z])/iu, height: 10.5 },
  { name: /^TO-?126(?!\d)(?!.*Horizontal)/iu, height: 14 },
  { name: /^TO-?220(?!\d).*Horizontal/iu, height: 4.4 },
  { name: /^TO-?220F/iu, height: 19 },
  { name: /^TO-?220(?!\d)/iu, height: 14.2 },
  { name: /^TO-?247(?!\d)(?!.*Horizontal)/iu, height: 25.3 },
];

/** Return the usual height of a drilled part whose name states its family. */
export const drilledHeight = (fit: Fit, name: string): number | undefined => {
  if (fit.kind !== 'through' || !/^drilled-(?:fab|silk)/u.test(fit.evidence)) {
    return undefined;
  }

  const height = families.find((family) => family.name.test(name))?.height;

  return typeof height === 'function' ? height(fit) : height;
};
