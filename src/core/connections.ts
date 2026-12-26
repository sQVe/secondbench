import { boardFace, boardviewPads, footprintKey } from './board.ts';
import type { Board, Part } from './board.ts';

/** One net of the layout, seen from a part that it touches. */
export interface Connection {
  readonly net: string;
  /** The numbers of the pads through which the part joins the net. */
  readonly pads: readonly string[];
  /** The other parts on the net, one entry for each footprint. */
  readonly others: readonly Part[];
}

const natural = new Intl.Collator('en', { numeric: true });

const bothFaces = (board: Board) => [false, true].flatMap((back) => boardFace(board, back).parts);

const touches = (part: Part, net: string) => boardviewPads(part).some((pad) => pad.net === net);

/** What the copper of the layout joins to a part. Pass the whole board, not one of its faces. */
export const connectionsOf = (board: Board, part: Part): readonly Connection[] => {
  const parts = bothFaces(board);
  const own = footprintKey(part);
  const pads = parts.filter((item) => footprintKey(item) === own).flatMap(boardviewPads);
  const joined = pads.filter((pad) => pad.net !== '');
  const ordered = joined.toSorted((one, other) => natural.compare(one.number, other.number));

  return Array.from(
    Map.groupBy(ordered, (pad) => pad.net),
    ([net, group]) => {
      const numbers = group.map((pad) => pad.number).filter((number) => number !== '');
      const others = parts.filter((item) => footprintKey(item) !== own && touches(item, net));
      // A drilled pad puts its part on both faces.
      const distinct = new Map(others.map((item) => [footprintKey(item), item]));

      return {
        net,
        pads: Array.from(new Set(numbers)),
        others: Array.from(distinct.values()).toSorted((one, other) =>
          natural.compare(one.reference, other.reference),
        ),
      };
    },
  );
};

/**
 * The net under a point on a part: that of its pad there, or on its body that of the
 * closest pad that joins it to another part.
 */
export const netAt = (
  board: Board,
  part: Part,
  { x, y, padId }: { readonly x: number; readonly y: number; readonly padId: string | null },
): string => {
  const pads = boardviewPads(part);

  if (padId !== null) {
    return pads.find((pad) => pad.id === padId)?.net ?? '';
  }

  const connections = connectionsOf(board, part).filter(({ others }) => others.length > 0);
  const nets = new Set(connections.map(({ net }) => net));

  const away = (pad: { readonly x: number; readonly y: number }) =>
    Math.hypot(pad.x - x, pad.y - y);

  const joined = pads.filter((pad) => nets.has(pad.net));

  return joined.toSorted((one, other) => away(one) - away(other)).at(0)?.net ?? '';
};
