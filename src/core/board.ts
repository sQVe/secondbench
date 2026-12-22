import { Schema } from 'effect';

const point = { x: Schema.Finite, y: Schema.Finite };
const outline = Schema.Array(Schema.Array(Schema.Struct(point)));

const slot = Schema.optionalKey(Schema.Array(Schema.Struct(point)));

const pad = Schema.Struct({
  ...point,
  outline,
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
      dnp: Schema.Boolean,
      excludedFromBom: Schema.Boolean,
    }),
  ),
  fit: Schema.optionalKey(
    Schema.Struct({
      kind: Schema.NonEmptyString,
      evidence: Schema.NonEmptyString,
      width: Schema.Finite,
      height: Schema.Finite,
      offset: Schema.Finite,
      offsetX: Schema.Finite,
      axis: Schema.optionalKey(Schema.Int),
      pitch: Schema.optionalKey(Schema.Finite),
      opening: Schema.optionalKey(Schema.Int),
    }),
  ),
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

export const boardSchema = Schema.Struct({
  title: Schema.NonEmptyString,
  licence: Schema.NonEmptyString,
  notice: Schema.NonEmptyString,
  credit: Schema.NonEmptyString,
  width: Schema.Finite,
  height: Schema.Finite,
  outline,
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

export const footprintKey = (placement: Part): string =>
  placement.footprintId ?? placement.reference;

export const boardFace = (board: Board, back: boolean): Board =>
  back ? { ...board, ...board.back } : board;
