import { Effect, Equal } from 'effect';
import { Command, Query } from 'effect/ui';
import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';

import { action as actionSchema } from '../core/api.ts';
import type { Action, Leads, PlayerBench } from '../core/api.ts';
import { applyPending, benchState, meterDisplay } from '../core/bench.ts';
import type { BenchState, MeterDisplay } from '../core/bench.ts';
import type { Part } from '../core/board.ts';
import { Desk } from '../core/desk.ts';

interface ReworkChoice<Message> {
  /** The step that the learner chose and must confirm. */
  readonly asked: Action | null;
  /** Ask to confirm a step, or none. */
  readonly ask: (action: Action | null) => Message;
  readonly act: (action: Action) => Message;
}

export class RepairState extends Query.StreamService<RepairState>()('bench/RepairState', {
  success: benchState,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Desk,
      ({ states }) =>
        () =>
          states,
    ),
  );
}

export class SendAction extends Command.Service<SendAction>()('bench/SendAction', {
  args: { action: actionSchema },
  mode: 'queue',
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Desk,
      ({ act }) =>
        ({ action }) =>
          act(action),
    ),
  );
}

/** What moves the leads of the server to where they are on the board. */
export const leadActions = (known: Leads, leads: Leads): readonly Action[] =>
  (['red', 'black'] as const)
    .filter((lead) => known[lead] !== leads[lead])
    .map((lead) => ({ _tag: 'placeLead', lead, pad: leads[lead] }));

/** A repaired or closed bench takes no more actions. */
export const takesActions = ({ isClosed, confirmed }: BenchState): boolean =>
  !isClosed && confirmed.finish?._tag !== 'repaired';

const problems: Readonly<Record<NonNullable<BenchState['problem']>, string>> = {
  finished: 'This repair is finished.',
  noSuchPad: 'The lead cannot touch that spot.',
  notReworkable: 'This part cannot be replaced.',
  partMissing: 'That place is already empty.',
  partPresent: 'There is a part in that place already.',
  powerOn: 'Switch off the power first.',
  tooManyCommands: 'This repair has used up its steps. Start it again.',
  unavailable: 'The bench could not do that. Try something else.',
};

const segments = [
  'abcdef',
  'bc',
  'abdeg',
  'abcdg',
  'bcfg',
  'acdfg',
  'acdefg',
  'abc',
  'abcdefg',
  'abcdfg',
];

const strokes = ['M2 1H10', 'M11 2V10', 'M11 12V20', 'M2 21H10', 'M1 12V20', 'M1 2V10', 'M2 11H10'];
const digitWidth = 15;
const pointWidth = 5;
const fineLimit = 10;
const fineDecimals = 3;
const coarseDecimals = 2;

export const voltsText = (volts: number): string => {
  const decimals = Math.abs(volts) < fineLimit ? fineDecimals : coarseDecimals;

  return volts.toFixed(decimals);
};

const meterText = (display: MeterDisplay): string =>
  display._tag === 'volts' ? voltsText(display.volts) : '---';

const digits = <Message>(h: Html.H<Message>, value: string) => {
  let x = 0;

  const marks = Array.from(value, (mark) => {
    const left = x;

    if (mark === '.') {
      x += pointWidth;

      return h.circle.attrs({ cx: String(left), cy: '20', r: '1.5' });
    }

    x += digitWidth;
    const lit = mark === '-' ? 'g' : (segments[Number(mark)] ?? '');

    const paths = strokes.map((stroke, index) => {
      const shade = lit.includes('abcdefg'.charAt(index)) ? 'lit' : 'dark';

      return h.path.attrs({ d: stroke, class: shade });
    });

    return h.g.attr('transform', `translate(${left})`).children(...paths);
  });

  return h.svg
    .attrs({ viewBox: `0 0 ${x} 23`, width: String(x), height: '23', 'aria-hidden': 'true' })
    .children(...marks);
};

const spoken = (display: MeterDisplay): string => {
  switch (display._tag) {
    case 'volts':
      return `${meterText(display)} volts DC`;

    case 'pending':
      return 'Measuring';

    case 'blank':
      return 'No reading';

    default:
      return display satisfies never;
  }
};

const meter = <Message>(h: Html.H<Message>, display: MeterDisplay) => {
  const spokenReading = h.span.class('spoken').children(spoken(display));
  const unit = h.span.attr('aria-hidden', 'true').children('V DC');

  return h.div
    .class('meter ' + display._tag)
    .attr('role', 'status')
    .attr('aria-label', 'Meter')
    .children(spokenReading, digits(h, meterText(display)), unit);
};

const power = <Message>(
  h: Html.H<Message>,
  { isPowered }: PlayerBench,
  isLocked: boolean,
  act: (action: Action) => Message,
) => {
  const checked = isPowered ? 'true' : 'false';
  const label = isPowered ? 'On' : 'Off';

  const toggle = h.button
    .attr('role', 'switch')
    .attr('aria-checked', checked)
    .disabled(isLocked)
    .on('click', act({ _tag: 'switchPower', on: !isPowered }))
    .children(label);

  return h.label.class('power').children('Power', toggle);
};

/** What stands in the way of the bench or of the last action, if anything. */
export const notice = (state: BenchState): string => {
  if (state.isClosed) {
    return 'The bench closed after a long pause or a restart of the server.';
  }

  if (!state.isConnected) {
    return 'No contact with the bench. Trying again…';
  }

  return state.problem === null ? '' : problems[state.problem];
};

/** The power and the meter, above everything that scrolls. */
export const rack = <Message>(
  h: Html.H<Message>,
  state: BenchState,
  leads: Leads,
  act: (action: Action) => Message,
): View.Content<Message> => {
  const text = notice(state);
  const warning = h.p.class('notice').attr('role', 'alert').children(text);
  const restart = state.isClosed ? h.a.attr('href', '').children('Start again') : null;

  return h.section
    .class('rack')
    .attr('aria-label', 'Instruments')
    .children(
      power(h, applyPending(state), !takesActions(state), act),
      meter(h, meterDisplay(state, leads)),
      warning,
      restart,
    );
};

/** Take the part off, or fit a new one on its empty place. Each is a step of its own. */
export const rework = <Message>(
  h: Html.H<Message>,
  state: BenchState,
  { reference, value, mounted, pads }: Part,
  { asked, ask, act }: ReworkChoice<Message>,
): View.Content<Message> | null => {
  const { removedParts, fittedParts, isPowered } = applyPending(state);

  // Test points and fiducials have one pad. The server refuses any other part that must stay.
  if (!mounted || pads.length < 2 || !takesActions(state)) {
    return null;
  }

  const isEmpty = removedParts.includes(reference);
  const fitted = fittedParts.includes(reference) ? 'You fitted a new part here.' : '';
  const place = isEmpty ? 'This place is empty.' : fitted;
  const note = isPowered ? 'Switch off the power to replace parts.' : place;
  const step = isEmpty ? `Fit a new ${reference}` : `Remove ${reference}`;
  const action: Action = { _tag: isEmpty ? 'fitPart' : 'removePart', part: reference };
  const group = h.div.class('rework').attr('role', 'group').attr('aria-label', 'Rework');
  const text = h.p.attr('aria-live', 'polite');

  if (!Equal.equals(asked, action) || isPowered) {
    const start = h.button.disabled(isPowered).on('click', ask(action)).children(`${step}…`);

    return group.children(text.children(note), start);
  }

  const question = text.children(`${step} (${value})? Leads on this part are lifted.`);
  const confirm = h.button.class('confirm').on('click', act(action)).children(step);
  const cancel = h.button.on('click', ask(null)).children('Cancel');

  // Cancel takes the place and the focus of the first button, so a held Enter key confirms nothing.
  return group.children(question, cancel, confirm);
};

/** The complaint of the customer, over the bench until the learner starts. */
export const ticket = <Message>(
  h: Html.H<Message>,
  { title, complaint, sequence }: PlayerBench,
  isOpen: boolean,
  close: Message,
): View.Content<Message> => {
  const label = sequence === 0 ? 'Start the repair' : 'Back to the bench';
  const start = h.button.on('click', close).children(label);

  return h.dialog
    .class('ticket')
    .attr('aria-label', 'Job ticket')
    .modal(isOpen)
    .on('cancel', close)
    .children(
      h.h2('Job ticket'),
      h.h3(title),
      h.p(complaint),
      h.p('Find the fault, replace the part and prove that the board works.'),
      start,
    );
};
