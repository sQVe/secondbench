import { boardFace, boardviewPads, footprintKey, isUncertain } from '../../core/board.ts';
import type { Board, Part } from '../../core/board.ts';
import { estimatedJoints } from './geometry.ts';
import { resolvePlacement } from './parts/markings.ts';
import { hasFeet } from './solder/feet.ts';
import { estimatedTails } from './solder/tails.ts';
import { estimatedWires } from './solder/wires.ts';

const uncertain = (part: Part) =>
  /^(?:DNP|DNI|DNL|NA|NS|NOT FITTED|NO LOAD)(?:$|[ (/])/iu.test(part.value.trim());

const pluggedNote = (fit: Part['fit']) => {
  if (fit?.mate !== undefined) {
    return 'Estimated board above, shown at ' + fit.mate;
  }

  if (!fit?.seat) {
    return undefined;
  }

  return fit.evidence === 'inline-rows'
    ? 'Estimated chip in this socket'
    : 'Estimated board plugged into this header';
};

const placementNote = (part: Part) => {
  if (part.estimatedSide === 'model') {
    return 'Estimated mounting side from its 3D model';
  }

  if (part.estimatedSide === 'hat') {
    return 'Estimated mounting side from the Raspberry Pi HAT layout';
  }

  if (part.estimatedSide === 'lands') {
    return 'Estimated mounting side from its lands';
  }

  const plugged = pluggedNote(part.fit);

  if (plugged !== undefined) {
    return plugged;
  }

  switch (part.fit?.evidence ?? '') {
    case 'opposite-paste':
      return 'Estimated mounting side from paste';
    case 'castellated-rows':
      return 'Estimated module variant';
    case 'raised-board':
      return 'Estimated height on its pins';
    default:
      return part.estimatedTail === undefined ? undefined : 'Estimated plug tails on both sides';
  }
};

const finishName = (part: Part, finish: string) => {
  // A fuse is drawn as a chip resistor, but it is not one.
  if (finish === 'resistor' && /^F\d/u.test(part.reference)) {
    return 'fuse';
  }

  return finish === 'led' ? 'LED' : finish;
};

const bodyNotes = (part: Part, info: ReturnType<typeof resolvePlacement>, leads: boolean) => {
  if (info.shape === 'estimated' && info.terminals === 'unknown') {
    return [leads ? 'Estimated envelope' : 'Estimated envelope only'];
  }

  const notes: string[] = [];

  if (info.shape !== 'unknown') {
    const shape = info.shape === 'step' ? 'STEP model' : 'Estimated body';

    notes.push(shape);
  }

  if (info.body) {
    if (info.shape === 'estimated' && info.body.statedHeight !== undefined) {
      notes.push('Estimated height ' + info.body.statedHeight + ' mm from footprint');
    }

    notes.push('Estimated ' + finishName(part, info.finish) + ' finish');
  }

  return notes;
};

// The shape does not show this type, so say it in words.
const typeNote = (part: Part, info: ReturnType<typeof resolvePlacement>) => {
  const type = part.fit?.corrected === true ? undefined : part.fit?.type;

  return type !== undefined && info.shape === 'estimated' && info.body?.kind === type
    ? 'Estimated type ' + finishName(part, type)
    : undefined;
};

const populationNotes = (part: Part, owner: Part, info: ReturnType<typeof resolvePlacement>) => {
  const notes: string[] = [];

  if (part.mounted && uncertain(part)) {
    notes.push('Population uncertain');
  }

  if (owner.layout?.excludedFromBom === true) {
    notes.push('Excluded from BOM');
  }

  const unmodelled = info.shape === 'unknown' && part.pads.length > 0;

  if (part.mounted && part.layout?.role === 'unknown' && unmodelled) {
    notes.push('Pads only');
  }

  return notes;
};

const absences = {
  user: 'as you said',
  ai: 'estimated by AI',
  value: 'estimated from its value',
  field: 'estimated from its field',
};

const absence = (part: Part | undefined) => {
  if (part?.layout?.dnp === true) {
    return ' · Not populated';
  }

  const said = part?.layout?.dnpEvidence;

  return said && ' · Not populated, ' + absences[said];
};

const samePlacement = (a: Part, b: Part) => {
  const together = a.x === b.x && a.y === b.y;

  return together && a.reference === b.reference && footprintKey(a) === footprintKey(b);
};

/** Find the assembly side of a footprint seen from its other face. IDs and references can repeat. */
const assembled = (board: Board, part: Part, back: boolean) => {
  if (part.layout) {
    return part;
  }

  const pads = boardviewPads(part);
  const ids = new Set(pads.map((pad) => pad.id));

  const owners = boardFace(board, !back).parts.filter(
    (other) => samePlacement(other, part) && boardviewPads(other).some((pad) => ids.has(pad.id)),
  );

  return owners.length === 1 ? owners[0] : undefined;
};

const addsLeads = (board: Board, part: Part, back: boolean) => {
  const face = boardFace(board, back).parts;
  const opposite = boardFace(board, !back).parts;
  const wired = estimatedWires(part, face).length > 0;
  const tailed = estimatedTails(face, opposite).some((tail) => tail.part === part);
  const footed = hasFeet(part) && estimatedJoints(part).length > 0;

  return wired || footed || tailed;
};

const leadNotes = (info: ReturnType<typeof resolvePlacement>, leads: boolean) =>
  info.terminals === 'geometry' || leads ? ['Estimated leads'] : [];

const answerNote = (part: Part, { confidence, kindSeen, named }: NonNullable<Part['fit']>) => {
  const doubt = isUncertain(part) ? ', but it was unsure' : '';
  const source = confidence === undefined ? 'from you' : 'estimated by AI' + doubt;

  if (named === true) {
    return `Kind from the part's name, size ${source}`;
  }

  return (kindSeen === true ? 'Kind from you, size ' : 'Kind and size ') + source;
};

/** Describe a part on one face. Pass the whole board, not one of its faces. */
export const evidence = (board: Board, part: Part, back: boolean): string => {
  const assembly = assembled(board, part, back);
  const absent = absence(assembly);

  if (absent !== undefined) {
    return absent;
  }

  const info = resolvePlacement(board, part, back);
  const leads = addsLeads(board, part, back);
  const notes = bodyNotes(part, info, leads);
  // Paste can place a body on the face that lacks the footprint's own facts.
  const owner = (part.mounted ? assembly : undefined) ?? part;

  const mounting = part.fit?.corrected === true ? answerNote(part, part.fit) : placementNote(part);

  if (mounting !== undefined) {
    notes.push(mounting);
  }

  const type = typeNote(part, info);

  if (type !== undefined) {
    notes.push(type);
  }

  notes.push(...populationNotes(part, owner, info));

  if (owner.modelFallback === true) {
    notes.push('Model unavailable');
  }

  if (info.conflict) {
    notes.push('Footprint conflicts with value');
  }

  notes.push(...leadNotes(info, leads));

  if (info.marking) {
    const source = info.ink === 'observed' ? 'Observed' : 'Estimated';

    notes.push(source + ' marking ' + info.marking.text);
  }

  return notes.map((note) => ' · ' + note).join('');
};

const quantity = (count: number, one: string, other: string) =>
  count + ' ' + (count === 1 ? one : other);

const unfitted = ({ layout }: Part) => {
  if (layout?.dnp === true || layout?.dnpEvidence === 'user') {
    return 'dnp';
  }

  return layout?.dnpEvidence === undefined ? undefined : 'estimatedDnp';
};

const outcome = (board: Board, part: Part, back: boolean) => {
  const absent = unfitted(part);

  if (absent) {
    return absent;
  }

  if (!part.mounted || (part.layout?.role ?? 'unknown') !== 'unknown') {
    return 'bare';
  }

  const info = resolvePlacement(board, part, back);

  if (info.terminals !== 'unknown') {
    return 'estimated';
  }

  if (info.shape === 'estimated') {
    return 'envelope';
  }

  return part.pads.length > 0 ? 'unknown' : 'bare';
};

const summaries = new WeakMap<Board, string>();

export const previewSummary = (board: Board): string => {
  const saved = summaries.get(board);

  if (saved !== undefined) {
    return saved;
  }

  const counts = { estimated: 0, envelope: 0, unknown: 0, dnp: 0, estimatedDnp: 0, bare: 0 };

  // A through pad is present on both faces. Count only the assembly side.
  for (const [back, side] of [
    [false, board],
    [true, board.back],
  ] as const) {
    for (const part of side.parts) {
      counts[outcome(board, part, back)]++;
    }
  }

  const notes = [quantity(counts.estimated, 'estimated body', 'estimated bodies')];

  if (counts.envelope > 0) {
    notes.push(quantity(counts.envelope, 'envelope', 'envelopes'));
  }

  if (counts.unknown > 0) {
    notes.push(
      quantity(counts.unknown, 'footprint shown as pads only', 'footprints shown as pads only'),
    );
  }

  if (counts.dnp > 0) {
    notes.push(counts.dnp + ' DNP');
  }

  if (counts.estimatedDnp > 0) {
    notes.push(counts.estimatedDnp + ' estimated DNP');
  }

  const result = notes.join(' · ');

  summaries.set(board, result);

  return result;
};
