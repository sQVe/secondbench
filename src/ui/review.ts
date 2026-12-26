import type { View } from 'effect/ui';
import type { Html } from 'effect/ui/html';

import type { FinishOutcome, PlayerBench, Shortfall } from '../core/api.ts';
import type { BenchState } from '../core/bench.ts';
import { notice, voltsText } from './repair.ts';

type Evidence = Extract<FinishOutcome, { _tag: 'needsEvidence' }>['readings'][number];

interface ReviewProps<Message> {
  readonly isOpen: boolean;
  readonly close: Message;
  /** Name the pad with this ID, such as `J3 pad 5`. */
  readonly padName: (pad: string) => string;
}

const reasons: Readonly<Record<Shortfall, string>> = {
  powerOff: 'The power was off.',
  beforeRework: 'You removed or fitted a part after this reading.',
  otherContacts: 'It does not measure what the customer complains about.',
  outsideGoal: 'The voltage is not right.',
};

const place = (pad: string | null, padName: (pad: string) => string) =>
  pad === null ? 'lifted' : padName(pad);

const evidenceRow = <Message>(
  h: Html.H<Message>,
  { volts, leads, shortfalls }: Evidence,
  padName: (pad: string) => string,
) => {
  const value = volts === null ? 'No reading' : `${voltsText(volts)} V`;
  const contacts = `Red on ${place(leads.red, padName)}, black on ${place(leads.black, padName)}`;
  const why = shortfalls.map((shortfall) => h.li(reasons[shortfall]));

  return h.li(h.strong(value), h.span(contacts), h.ul(...why));
};

const verdict = <Message>(
  h: Html.H<Message>,
  finish: FinishOutcome,
  { caseId, fittedParts }: PlayerBench,
  padName: (pad: string) => string,
): readonly View.Content<Message>[] => {
  switch (finish._tag) {
    case 'repaired': {
      const again = `?case=${encodeURIComponent(caseId)}&again`;

      return [
        h.h3('The board works'),
        h.p('Your measurement proves the repair.'),
        h.p(`New parts: ${fittedParts.join(', ')}`),
        h.a.attr('href', again).children('Do this repair again'),
      ];
    }

    case 'boardFails':
      return [
        h.h3('The board does not work yet'),
        h.p('Your measurement is good, but the board as a whole is not. Is every part in place?'),
      ];

    case 'needsEvidence': {
      const rows = finish.readings.toReversed().map((item) => evidenceRow(h, item, padName));

      return [
        h.h3('No measurement proves the repair yet'),
        h.p(
          'Measure what the customer complains about, with the power on, after your last change.',
        ),
        h.ol.class('evidence').children(...rows),
      ];
    }

    default:
      return finish satisfies never;
  }
};

/** What the check at the end says, with the reasons when a proof is missing. */
export const review = <Message>(
  h: Html.H<Message>,
  state: BenchState,
  { isOpen, close, padName }: ReviewProps<Message>,
): View.Content<Message> => {
  const { confirmed, pending } = state;
  const isChecking = pending.length > 0;
  const text = notice(state) || (isChecking ? 'Checking the board…' : 'There is no result yet.');
  const waiting = h.p.attr('role', 'status').children(text);

  const result =
    isChecking || confirmed.finish === null
      ? [waiting]
      : verdict(h, confirmed.finish, confirmed, padName);

  const back = h.button.on('click', close).children('Back to the bench');

  return h.dialog
    .class('ticket')
    .attr('aria-label', 'Result')
    .modal(isOpen)
    .on('cancel', close)
    .children(h.h2('Result'), ...result, back);
};
