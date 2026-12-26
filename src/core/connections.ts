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
