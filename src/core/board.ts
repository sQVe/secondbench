import { Schema } from 'effect';

export const layoutMebibytes = 32;

/** The largest layout file a private preview accepts, in bytes. */
export const layoutLimit = 33_554_432;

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
      /** The extent of the printed drawing, in the coordinates of the part. */
      silkscreen: Schema.optionalKey(
        Schema.Struct({
          left: Schema.Finite,
          top: Schema.Finite,
          right: Schema.Finite,
          bottom: Schema.Finite,
        }),
      ),
      role: Schema.String,
      /** KiCad's own flag. */
      dnp: Schema.Boolean,
      /** Where an explicit marker says so without the flag, or that the user or the AI did. The markers are estimates. */
      dnpEvidence: Schema.optionalKey(Schema.Literals(['value', 'field', 'user', 'ai'])),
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
      /** The body follows an answer from the user or the AI, so no rule may drop it. */
      corrected: Schema.optionalKey(Schema.Literal(true)),
      /** How sure the AI is of its answer, from 0 to 1. Without this, a corrected body comes from the user. */
      confidence: Schema.optionalKey(Schema.Finite),
      /** The user told the kind by looking at the board, so the AI estimated only the size. */
      kindSeen: Schema.optionalKey(Schema.Literal(true)),
      /** The kind of a corrected body comes from the name of the part, not from the answer. */
      named: Schema.optionalKey(Schema.Literal(true)),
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
  copper: Schema.Array(Schema.String),
  silk: Schema.Array(Schema.String),
  parts: Schema.Array(part),
  vias: Schema.Array(Schema.Struct({ ...point, drill: Schema.Finite, tented: Schema.Boolean })),
  openings: Schema.Array(Schema.String),
};

const omission = Schema.Literals(['files', 'images', 'fonts']);

const length = Schema.Finite.check(Schema.isGreaterThan(0));

/** What an estimated outline follows: the unclear edge in the file, or the parts if the file has no edge. */
const outlineBasis = Schema.Literals(['edge', 'parts']);

/** The size in millimetres of the outline that a preview may estimate. */
export const outlineEstimate = Schema.Struct({
  width: length,
  height: length,
  basis: outlineBasis,
});

export type OutlineEstimate = typeof outlineEstimate.Type;

export const boardSchema = Schema.Struct({
  title: Schema.NonEmptyString,
  licence: Schema.NonEmptyString,
  notice: Schema.NonEmptyString,
  credit: Schema.NonEmptyString,
  omitted: Schema.optionalKey(Schema.Array(omission)),
  outlineEstimated: Schema.optionalKey(outlineBasis),
  /** How many footprints would go to the AI if the user agrees. Without this, there is nothing to ask. */
  estimable: Schema.optionalKey(Schema.Int),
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

/**
 * An AI that is less sure than this is often wrong. On 50 known boards that held for 31% of the
 * footprints, and they had 80% of its mistakes.
 */
export const sureEnough = 0.9;

/** Tell whether the AI was unsure about this body. A probe can then name a contact that the real part hides. */
export const isUncertain = ({ mounted, fit }: Part): boolean =>
  mounted && fit?.confidence !== undefined && fit.confidence < sureEnough;
