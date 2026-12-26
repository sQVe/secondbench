import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';

import { boardFace, boardviewPads, surfacePads } from '../core/board.ts';
import type { Board, Pad, Part } from '../core/board.ts';
import { connectionsOf } from '../core/connections.ts';
import type { Connection } from '../core/connections.ts';
import { partKind } from '../core/partKind.ts';
import { evidence, marking, pick } from './render/render.ts';

interface Place {
  readonly back: boolean;
  readonly x: number;
  readonly y: number;
  readonly padId: string | null;
}

type Found =
  | { readonly part: Part; readonly pad: Pad }
  | { readonly part: undefined; readonly pad: undefined };

interface Hit {
  readonly part: Part | null | undefined;
  readonly pad: Pad | null | undefined;
}

interface Selected<Message> {
  readonly location: Place | null;
  readonly volts: number | undefined;
  /** The net whose connection is lit on the board. */
  readonly net: string;
  /** Light the connection of another net. */
  readonly light: (net: string) => Message;
}

export const resolvePad = (board: Board, id: string | null, technical = false): Found => {
  if (id !== null) {
    for (const part of board.parts) {
      const pads = technical ? boardviewPads(part) : surfacePads(part);
      const pad = pads.find((candidate) => candidate.id === id);

      if (pad) {
        return { part, pad };
      }
    }
  }

  return { part: undefined, pad: undefined };
};

const padDescription = (part: Part, pad: Pad) => {
  const aperture =
    (pad.exposed?.length ?? 0) > 0 ? ' · Drawn mask opening' : ' · No assigned mask opening';

  const copper = part.copperOnly?.includes(pad) === true ? aperture : '';
  const number = pad.number ? ' · Pad ' + pad.number : '';
  const net = pad.net ? (number ? ' / ' : ' · ') + pad.net : '';

  return number + net + copper;
};

/** The part and the pad at a place. Pass the whole board, not one of its faces. */
export const inspected = (pack: Board, location: Place): Hit | null => {
  const board = boardFace(pack, location.back);

  return location.padId === null
    ? pick(board, location, true)
    : resolvePad(board, location.padId, true);
};

const describe = (pack: Board, location: Place, net: string) => {
  const hit = inspected(pack, location);

  if (!hit?.part) {
    return 'Solder mask or opening';
  }

  const side = location.back ? 'Back' : 'Front';

  const part =
    side +
    ' · ' +
    hit.part.reference +
    ' · ' +
    hit.part.value +
    evidence(pack, hit.part, location.back);

  if (location.padId === null || !hit.pad || hit.pad.net !== net) {
    return part;
  }

  return part + padDescription(hit.part, hit.pad);
};

export const inspectedNet = (pack: Board, location: Place | null): string =>
  typeof location?.padId === 'string' ? (inspected(pack, location)?.pad?.net ?? '') : '';

const list = new Intl.ListFormat('en');

const titleOf = (pack: Board, part: Part, back: boolean) => {
  const mark = marking(pack, part, back);
  const marked = mark === undefined ? '' : ` (marked ${mark})`;

  return `${part.reference} · ${partKind(part).name}${marked}`;
};

/** KiCad makes up a name such as `Net-(D2-A)` for a net that nobody named. */
const givenName = (net: string) => {
  if (net === 'GND') {
    return ' · ground';
  }

  return /^(?:Net|unconnected)-\(/u.test(net) ? '' : ` · ${net.replaceAll(/[~{}]/gu, '')}`;
};

const padsText = ({ pads }: Connection) => {
  if (pads.length === 0) {
    return 'Pad';
  }

  return `${pads.length === 1 ? 'Pad' : 'Pads'} ${list.format(pads)}`;
};

const othersText = ({ others }: Connection) => {
  const names = others.map((part) => `${part.reference} (${partKind(part).name})`);

  return names.length === 0 ? 'Joined to no other part' : `Joined to ${list.format(names)}`;
};

export const highlightName = (board: Board, location: Place, net: string): string => {
  const part = inspected(board, location)?.part;

  if (!part) {
    return '';
  }

  const connection = connectionsOf(board, part).find((item) => item.net === net);

  return connection ? part.reference + ' · ' + padsText(connection) : part.reference;
};

const connectionList = <Message>(
  h: Html.H<Message>,
  connections: readonly Connection[],
  { net, light, volts }: Selected<Message>,
) => {
  if (connections.length === 0) {
    return h.p('No copper joins this to another part.');
  }

  const rows = connections.map((connection) => {
    const pressed = connection.net === net ? 'true' : 'false';
    const name = padsText(connection) + givenName(connection.net);

    return h.button
      .attr('aria-pressed', pressed)
      .on('click', light(connection.net))
      .children(h.strong(name), h.span(othersText(connection)));
  });

  const lit = connections.find((connection) => connection.net === net);
  const isShared = lit !== undefined && lit.others.length > 0;
  const shared = 'A voltage measured on any lit pad is the same for all of these parts.';

  const reference =
    lit && typeof volts === 'number'
      ? h.p(
          h.strong(`Working board · ${padsText(lit)}`),
          `${volts.toFixed(2)} V to ground (estimated)`,
        )
      : null;

  const lesson = isShared ? h.p(shared) : null;
  const prompt = net === '' ? h.p('Choose a pad to highlight its copper.') : null;

  return h.div
    .class('connections')
    .attr('role', 'group')
    .attr('aria-label', 'Connections')
    .children(reference, prompt, ...rows, lesson);
};

/** What the inspected part is, what it does and what shares its connections. */
export const inspector = <Message>(
  h: Html.H<Message>,
  pack: Board,
  selected: Selected<Message>,
): readonly View.Content<Message>[] => {
  const { location } = selected;

  if (!location) {
    return [h.p('Inspect a part or a pad to see what it is and what it is joined to.')];
  }

  const part = inspected(pack, location)?.part;
  const technical = h.p.class('technical').children(describe(pack, location, selected.net));

  if (!part) {
    return [technical];
  }

  // Keep the inspected pad first, without moving buttons when the user switches rows.
  const initial = inspectedNet(pack, location);

  const rows = connectionsOf(pack, part).toSorted(
    (a, b) => Number(b.net === initial) - Number(a.net === initial),
  );

  return [
    h.h3(titleOf(pack, part, location.back)),
    h.p(partKind(part).purpose),
    connectionList(h, rows, selected),
    technical,
  ];
};
