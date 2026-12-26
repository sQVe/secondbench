import { Schema } from 'effect';

const point = { x: Schema.Finite, y: Schema.Finite };
const outline = Schema.Array(Schema.Array(Schema.Struct(point)));

const slot = Schema.optionalKey(Schema.Array(Schema.Struct(point)));

const pad = Schema.Struct({
  ...point,
  outline,
  exposed: Schema.optionalKey(outline),
  slot,
  id: Schema.NonEmptyString,
  sourceId: Schema.optionalKey(Schema.NonEmptyString),
  number: Schema.String,
  net: Schema.String,
  width: Schema.Finite,
  height: Schema.Finite,
  drill: Schema.Finite,
});

const part = Schema.Struct({
  footprintId: Schema.optionalKey(Schema.NonEmptyString),
  ...point,
  reference: Schema.String,
  package: Schema.String,
  value: Schema.String,
  angle: Schema.Finite,
  mounted: Schema.Boolean,
  layout: Schema.optionalKey(
    Schema.Struct({
      fabrication: outline,
      courtyard: outline,
      role: Schema.String,
      /** KiCad's own flag. */
      dnp: Schema.Boolean,
      /** Where an explicit marker says so without the flag. This is an estimate. */
      dnpEvidence: Schema.optionalKey(Schema.Literals(['value', 'field'])),
      excludedFromBom: Schema.Boolean,
      bodySizeMm: Schema.optionalKey(
        Schema.Struct({ width: Schema.Finite, height: Schema.Finite, depth: Schema.Finite }),
      ),
    }),
  ),
  fit: Schema.optionalKey(
    Schema.Struct({
      /** The shape that the renderer draws. */
      kind: Schema.NonEmptyString,
      /** What the footprint names the part, if a plain shape shows that better than the shape of its type. */
      type: Schema.optionalKey(Schema.NonEmptyString),
      evidence: Schema.NonEmptyString,
      width: Schema.Finite,
      height: Schema.Finite,
      offset: Schema.Finite,
      offsetX: Schema.Finite,
      axis: Schema.optionalKey(Schema.Int),
      pitch: Schema.optionalKey(Schema.Finite),
      opening: Schema.optionalKey(Schema.Int),
      depth: Schema.optionalKey(Schema.Finite),
      /** How far the body stands above the board, for a module on pins or an axial part on end. This is an estimate. */
      rise: Schema.optionalKey(Schema.Finite),
      /** The header that shows the plugged-in board above this one too. */
      mate: Schema.optionalKey(Schema.NonEmptyString),
      /** The header under a plugged-in board or the socket under a chip, drawn beneath it. */
      seat: Schema.optionalKey(
        Schema.Struct({
          kind: Schema.NonEmptyString,
          evidence: Schema.NonEmptyString,
          width: Schema.Finite,
          height: Schema.Finite,
          offset: Schema.Finite,
          offsetX: Schema.Finite,
          axis: Schema.Int,
          pitch: Schema.Finite,
          depth: Schema.Finite,
          rows: Schema.Int,
          spacing: Schema.optionalKey(Schema.Finite),
        }),
      ),
      /** Where the case leaves contacts free, in the coordinates of the part. These are estimates. */
      openings: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            x: Schema.Finite,
            y: Schema.Finite,
            width: Schema.Finite,
            height: Schema.Finite,
          }),
        ),
      ),
      actuator: Schema.optionalKey(Schema.Finite),
      solderIds: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
      thermalId: Schema.optionalKey(Schema.NonEmptyString),
      antenna: Schema.optionalKey(Schema.Finite),
      rows: Schema.optionalKey(Schema.Int),
      spacing: Schema.optionalKey(Schema.Finite),
    }),
  ),
  /** What shows that the part sits on this face and not on that of its footprint. This is an estimate. */
  estimatedSide: Schema.optionalKey(Schema.Literals(['model', 'hat', 'lands'])),
  estimatedTail: Schema.optionalKey(Schema.Struct({ axis: Schema.Int, start: Schema.Finite })),
  modelFallback: Schema.optionalKey(Schema.Boolean),
  models: Schema.Array(Schema.NonEmptyString),
  estimatedTerminals: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        padId: Schema.NonEmptyString,
        pin: Schema.optionalKey(Schema.Boolean),
        vertices: Schema.Array(Schema.Int),
      }),
    ),
  ),
  estimatedBody: Schema.optionalKey(Schema.Struct({ width: Schema.Finite, height: Schema.Finite })),
  pads: Schema.Array(pad),
  copperOnly: Schema.optionalKey(Schema.Array(pad)),
});

const face = {
  finish: Schema.optionalKey(
    Schema.Struct({
      mask: Schema.optionalKey(Schema.String),
      silk: Schema.optionalKey(Schema.String),
      metal: Schema.optionalKey(Schema.String),
    }),
  ),
  /** What the board shows. One shape can hold several nets that a solder bridge joins. */
  copper: Schema.Array(Schema.String),
  /** The copper of each net by itself, bridges left out. */
  nets: Schema.Array(Schema.Struct({ net: Schema.String, copper: Schema.Array(Schema.String) })),
  silk: Schema.Array(Schema.String),
  parts: Schema.Array(part),
  vias: Schema.Array(Schema.Struct({ ...point, drill: Schema.Finite, tented: Schema.Boolean })),
  openings: Schema.Array(Schema.String),
};

const reimport = 'This board format is out of date. Import the KiCad layout again.';

const boardVersion = Schema.Int.check(
  Schema.makeFilter((value) => value >= 1, { message: reimport }),
  Schema.makeFilter((value) => value <= 1, {
    message: 'Update secondbench to read this newer board format.',
  }),
).pipe(Schema.annotateKey({ messageMissingKey: reimport }));

export const boardSchema = Schema.Struct({
  version: boardVersion,
  title: Schema.NonEmptyString,
  licence: Schema.NonEmptyString,
  notice: Schema.NonEmptyString,
  credit: Schema.NonEmptyString,
  /** What a trial import left out of the layout. */
  omitted: Schema.optionalKey(Schema.Array(Schema.Literals(['files', 'images', 'fonts']))),
  /** The outline of a trial import is an estimate that follows an unclear edge or, without one, the parts. */
  outlineEstimated: Schema.optionalKey(Schema.Literals(['edge', 'parts'])),
  width: Schema.Finite,
  height: Schema.Finite,
  outline,
  milling: Schema.optionalKey(
    Schema.Array(Schema.Struct({ boundary: Schema.Array(Schema.Struct(point)), holes: outline })),
  ),
  thickness: Schema.Finite,
  meshes: Schema.Record(
    Schema.String,
    Schema.Struct({
      file: Schema.NonEmptyString,
      primitives: Schema.optionalKey(Schema.NonEmptyString),
      transforms: Schema.optionalKey(Schema.NonEmptyString),
      materials: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            baseColorFactor: Schema.optionalKey(Schema.Array(Schema.Finite)),
            metallicFactor: Schema.optionalKey(Schema.Finite),
            roughnessFactor: Schema.optionalKey(Schema.Finite),
            alphaMode: Schema.optionalKey(Schema.String),
            alphaCutoff: Schema.optionalKey(Schema.Finite),
            doubleSided: Schema.optionalKey(Schema.Boolean),
          }),
        ),
      ),
      terminalFinish: Schema.String,
      terminalMaxZ: Schema.NullOr(Schema.Finite),
      panelUV: Schema.optionalKey(Schema.Array(Schema.Array(Schema.Finite))),
      estimatedColors: Schema.optionalKey(Schema.NonEmptyString),
      window: Schema.optionalKey(
        Schema.Struct({ ...point, z: Schema.Finite, radius: Schema.Finite }),
      ),
      positions: Schema.NonEmptyString,
      normals: Schema.NonEmptyString,
      colors: Schema.NonEmptyString,
      indices: Schema.NonEmptyString,
    }),
  ),
  ...face,
  back: Schema.Struct(face),
  mounts: Schema.Array(
    Schema.Struct({
      ...point,
      slot,
      radius: Schema.Finite,
      inOutline: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  markings: Schema.Array(
    Schema.Struct({
      reference: Schema.String,
      text: Schema.String,
      angle: Schema.Finite,
      pinOne: Schema.optionalKey(Schema.String),
    }),
  ),
});

export const parseBoard = Schema.decodeUnknownEffect(boardSchema, { onExcessProperty: 'error' });

export type Board = typeof boardSchema.Type;
export type Part = typeof part.Type;
export type Pad = typeof pad.Type;

const drawings = new WeakMap<Part, readonly Pad[]>();

// KiCad can reorder pads with the same number after rotation. Draw a small
// plated land over its thermal pad and use that same order for inspection.
const broadFirst = (a: Pad, b: Pad) => b.width * b.height - a.width * a.height;

export const boardviewPads = (placement: Part): readonly Pad[] => {
  const cached = drawings.get(placement);

  if (cached) {
    return cached;
  }

  const pads = placement.pads.toSorted(broadFirst);

  const layers = placement.copperOnly
    ? placement.copperOnly.toSorted(broadFirst).concat(pads)
    : pads;

  drawings.set(placement, layers);

  return layers;
};

// A separately drawn mask aperture exposes copper without making the land a package terminal.
export const surfacePads = (placement: Part): readonly Pad[] => {
  const apertures = placement.copperOnly?.filter((p) => Boolean(p.exposed?.length));

  return apertures && apertures.length > 0 ? [...placement.pads, ...apertures] : placement.pads;
};

/** Vias under a chip have holes up to 0.3 mm, and the legs of parts start at 0.4 mm. */
export const smallestLeg = 0.35;

export const exposedRings = (land: Pad): Pad['outline'] => land.exposed ?? land.outline;

export const footprintKey = (placement: Part): string =>
  placement.footprintId ?? placement.reference;

export const boardFace = (board: Board, back: boolean): Board =>
  back ? { ...board, ...board.back } : board;

const emptied = ({
  estimatedTerminals: _terminals,
  estimatedTail: _tail,
  estimatedBody: _body,
  fit: _fit,
  ...bare
}: Part): Part => ({ ...bare, mounted: false, models: [] });

/** The board after these parts came off. Their pads stay. */
export const withoutParts = (board: Board, references: readonly string[]): Board => {
  if (references.length === 0) {
    return board;
  }

  const strip = (parts: readonly Part[]) =>
    parts.map((item) => (references.includes(item.reference) ? emptied(item) : item));

  return {
    ...board,
    parts: strip(board.parts),
    back: { ...board.back, parts: strip(board.back.parts) },
  };
};
