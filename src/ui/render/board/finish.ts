import { boardFace, boardviewPads, exposedRings, surfacePads } from '../../../core/board.ts';
import type { Board, Part } from '../../../core/board.ts';
import { firstCorner } from '../parts/markings.ts';
import { buttonRadius, coreSize, packageBody, isSod323, shielded } from '../parts/packages.ts';
import { radians } from '../placement.ts';
import { artworkBudget, bevel, hole, inMemory, pathOf, plating, prepare } from './artwork.ts';
import type { Face } from './artwork.ts';
import { coating } from './coating.ts';

type Brush = CanvasRenderingContext2D;

type Mark = Board['markings'][number];

type Body = NonNullable<ReturnType<typeof packageBody>>;

const portSpacing = 1.2;
const portDiameter = 0.56;
const pinWidth = 0.32;

const layer = (brush: Brush, paths: readonly string[], color: string) => {
  const outline = new Path2D(paths.join(' '));

  brush.save();
  brush.clip(outline, 'evenodd');
  brush.fillStyle = color;
  brush.fillRect(0, 0, brush.canvas.width, brush.canvas.height);
  brush.restore();
};

const sensor = (brush: Brush, size: number) => {
  brush.fillStyle = '#848784';
  brush.beginPath();
  brush.roundRect(-size / 2, -size / 2, size, size, pinWidth);
  brush.fill();
  brush.strokeStyle = '#e7e1d7';
  brush.lineWidth = plating;
  brush.stroke();

  for (const x of [-portSpacing, 0, portSpacing]) {
    for (const y of [-portSpacing, 0, portSpacing]) {
      brush.save();
      brush.translate(x, y);
      hole(brush, portDiameter + plating, '#ede8da');
      hole(brush, portDiameter, '#191718');
      brush.restore();
    }
  }
};

const housing = (brush: Brush, body: NonNullable<ReturnType<typeof packageBody>>) => {
  const { width, height } = body;

  if (body.kind === 'socket' && body.evidence !== 'opposing-rows') {
    brush.strokeStyle = '#555458';
    brush.lineWidth = plating;

    brush.strokeRect(
      -width / 2 + bevel,
      -height / 2 + bevel,
      width - bevel * 2,
      height - bevel * 2,
    );

    brush.fillStyle = '#151518';

    for (const side of [-1, 1]) {
      brush.fillRect(-width / 2, side * (height / 2 - pinWidth), width, bevel);
    }
  }
};

const pinOne = (brush: Brush, shape: string) => {
  const radius = 0.21;

  brush.fillStyle = '#efe6c8';
  brush.beginPath();

  if (shape === 'triangle') {
    brush.moveTo(-radius, radius);
    brush.lineTo(radius, -radius);
    brush.lineTo(radius, radius);
    brush.closePath();
  } else {
    brush.arc(0, 0, radius, 0, Math.PI * 2);
  }

  brush.fill();
};

const letterStyle = (body: NonNullable<ReturnType<typeof packageBody>>) => {
  if (body.core) {
    return { size: 0.55, width: 0.88, offset: 0, ink: '#e6e8df' };
  }

  if (body.kind === 'sensor') {
    return { size: 0.51, width: 2.6, offset: -1.96, ink: '#f5eedb' };
  }

  if (body.kind === 'chip' && body.width > body.height && body.width < 2) {
    return { size: 0.51, width: 0.8, offset: 0, ink: '#c7c3b9' };
  }

  const large = 4;
  const printFraction = 0.66;

  if (Math.min(body.width, body.height) > large) {
    return {
      size: 1.04,
      width: Math.max(body.width, body.height) * printFraction,
      offset: 0,
      ink: '#afa78e',
    };
  }

  if (body.width < body.height) {
    return { size: 0.65, width: 1.94, offset: -0.12, ink: '#b9ad91' };
  }

  return { size: 0.91, width: 2.05, offset: 0.36, ink: '#a09f99' };
};

const lettering = (brush: Brush, part: Part, body: Body, mark: Mark, back: boolean) => {
  const pin = firstCorner(part, body);

  if (mark.pinOne !== undefined && pin) {
    brush.save();

    brush.scale(Math.sign(pin.x) || 1, Math.sign(pin.y) || 1);
    brush.translate(body.width / 2 - pinWidth, body.height / 2 - pinWidth);
    pinOne(brush, mark.pinOne);
    brush.restore();
  }

  const direction = back ? -1 : 1;

  if (isSod323(part)) {
    const clearance = 0.22;

    brush.translate(direction * clearance, 0);
  }

  brush.rotate(radians(part.angle + direction * mark.angle));
  brush.scale(direction, 1);
  const style = letterStyle(body);
  const long = 6;
  const width = Math.max(body.width, body.height);
  const printWidth = 0.78;
  const glyph = 0.61;

  if (mark.text.length > long && body.kind !== 'sensor') {
    style.width = width * printWidth;
    style.size = Math.min(style.size, style.width / (glyph * mark.text.length));
    style.offset = 0;
  }

  brush.font = 'bold ' + style.size + 'px monospace';
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';
  brush.fillStyle = style.ink;
  brush.fillText(mark.text, 0, style.offset, style.width);
};

export const pageBrush = (width: number, height: number): Brush | null => {
  const canvas = document.createElement('canvas');

  canvas.width = width;
  canvas.height = height;

  return canvas.getContext('2d', inMemory);
};

const packageColor = (body: Body) => {
  if (shielded(body) || body.kind === 'crystal') {
    return '#bfc0bd';
  }

  if (body.kind === 'socket' && body.evidence === 'opposing-rows') {
    return '#d1c6b0';
  }

  switch (body.kind) {
    case 'capacitor':
      return '#c39870';
    case 'led':
      return '#eee1bb';
    case 'sensor':
      return '#848784';
    default:
      return '#24252a';
  }
};

export const packagePrint = (
  part: Part,
  body: Body,
  mark: Mark | undefined,
  back: boolean,
  inkOnly = false,
): HTMLCanvasElement => {
  const limit = 1024;
  const { width, height } = coreSize(body);
  const brush = prepare({ width, height }, limit, pageBrush);

  if (inkOnly && mark) {
    brush.translate(width / 2, height / 2);
    lettering(brush, part, body, mark, back);

    return brush.canvas;
  }

  brush.fillStyle = packageColor(body);
  brush.fillRect(0, 0, width, height);
  brush.translate(width / 2, height / 2);
  housing(brush, body);

  if (body.kind === 'switch' && body.opening === undefined) {
    hole(brush, buttonRadius(body) * 2 + plating, '#cac9c1');
    hole(brush, buttonRadius(body) * 2, '#4d4b48');
  }

  if (body.kind === 'sensor') {
    sensor(brush, width);
  }

  if (mark) {
    lettering(brush, part, body, mark, back);
  }

  return brush.canvas;
};

export const diagramInk = {
  background: '#12242c',
  copper: '#265464',
  outline: '#8cced1',
  reference: '#f6fafb',
  pad: '#e7b970',
  selected: '#73ffbb',
};

const boardCanvas = (board: Board, textureLimit: number) => {
  const brush = prepare(board, Math.min(artworkBudget, textureLimit), pageBrush);

  brush.clip(pathOf(board.outline), 'evenodd');

  return brush;
};

const metalMask = {
  background: '#000',
  copper: '#fff',
  pad: '#fff',
  outline: '#000',
  reference: '#000',
};

const paintDiagram = (brush: Brush, board: Board, back: boolean, ink: typeof metalMask) => {
  brush.fillStyle = ink.background;
  brush.fillRect(0, 0, board.width, board.height);
  layer(brush, board.copper, ink.copper);
  brush.lineWidth = 0.045;
  brush.strokeStyle = ink.outline;
  brush.font = 'bold 0.48px monospace';
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';

  for (const part of board.parts) {
    const body = packageBody(part);

    for (const pad of boardviewPads(part)) {
      brush.save();
      brush.fillStyle = ink.pad;
      brush.clip(pathOf(pad.outline), 'evenodd');
      brush.fillRect(0, 0, board.width, board.height);
      brush.restore();
    }

    if (!body && part.pads.length === 0) {
      continue;
    }

    brush.save();
    brush.translate(part.x, part.y);

    if (body) {
      brush.rotate(-radians(part.angle));
      brush.translate(body.offsetX ?? 0, body.offset);
      brush.strokeRect(-body.width / 2, -body.height / 2, body.width, body.height);
      brush.rotate(radians(part.angle));
    }

    if (back) {
      brush.scale(-1, 1);
    }

    const labelWidth = brush.measureText(part.reference).width;
    const labelHeight = 0.59;

    brush.fillStyle = ink.background;
    brush.fillRect(-labelWidth / 2, -labelHeight / 2, labelWidth, labelHeight);
    brush.fillStyle = ink.reference;
    brush.fillText(part.reference, 0, 0);
    brush.restore();
  }
};

// The diagram is opaque. Its spare alpha channel carries metal coverage through texture filtering.
const recordCoverage = (brush: Brush, pixels: ImageData) => {
  const { width, height, data } = pixels;
  const rows = 128;
  const channels = 4;
  const alpha = 3;

  for (let y = 0; y < height; y += rows) {
    const mask = brush.getImageData(0, y, width, Math.min(rows, height - y)).data;
    const start = y * width * channels;

    for (let i = 0; i < mask.length; i += channels) {
      data[start + i + alpha] = mask[i] ?? 0;
    }
  }
};

export const drawing = (board: Board, textureLimit: number, back: boolean): ImageData => {
  const brush = boardCanvas(board, textureLimit);

  paintDiagram(brush, board, back, diagramInk);
  // Keep the bytes for context recovery and release the temporary canvas backing store.
  const { width, height } = brush.canvas;
  const pixels = brush.getImageData(0, 0, width, height);

  paintDiagram(brush, board, back, metalMask);
  recordCoverage(brush, pixels);

  brush.canvas.width = 0;

  return pixels;
};

/** What the artwork of one side needs from the board. */
export const artworkFace = (board: Board, back: boolean): Face => {
  const face = boardFace(board, back);
  const { width, height, outline, copper, openings, silk, vias } = face;

  const lands = face.parts.flatMap(surfacePads).map((pad) => ({
    x: pad.x,
    y: pad.y,
    height: pad.height,
    drill: pad.drill,
    slot: pad.slot,
    rings: exposedRings(pad),
  }));

  return { width, height, outline, copper, openings, silk, vias, lands, colors: coating(face) };
};
