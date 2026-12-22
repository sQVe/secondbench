import { boardviewPads, exposedRings, surfacePads } from '../../core/board.ts';
import type { Board, Part } from '../../core/board.ts';
import { coating } from './coating.ts';
import { firstCorner } from './markings.ts';
import { buttonRadius, coreSize, packageBody, isSod323, shielded } from './packages.ts';
import { radians } from './placement.ts';

type Brush = CanvasRenderingContext2D;

type Mark = Board['markings'][number];

type Body = NonNullable<ReturnType<typeof packageBody>>;

const pixelsPerMillimetre = 144;
const plating = 0.07;

const pathOf = (rings: Board['outline']) => {
  const path = new Path2D();

  for (const ring of rings) {
    const start = ring[0];

    if (!start) {
      continue;
    }

    path.moveTo(start.x, start.y);

    for (const point of ring) {
      path.lineTo(point.x, point.y);
    }

    path.closePath();
  }

  return path;
};

const portSpacing = 1.2;
const portDiameter = 0.56;
const bevel = 0.15;
const pinWidth = 0.32;

const gold = ['#83531b', '#d9a146', '#fff2bc', '#b48632', '#eacd7b'];
const silver = ['#555459', '#c3c0b9', '#fffef2', '#918e8d', '#e4dfd4', '#696667'];

const layer = (brush: Brush, paths: readonly string[], color: string) => {
  const outline = new Path2D(paths.join(' '));

  brush.save();
  brush.clip(outline, 'evenodd');
  brush.fillStyle = color;
  brush.fillRect(0, 0, brush.canvas.width, brush.canvas.height);
  brush.restore();
};

const hole = (brush: Brush, diameter: number, color: string) => {
  brush.fillStyle = color;
  brush.beginPath();
  brush.arc(0, 0, diameter / 2, 0, 2 * Math.PI);
  brush.fill();
};

const metal = (brush: Brush, height: number, colors: string[]) => {
  const gradient = brush.createLinearGradient(0, -height / 2, 0, height / 2);

  colors.forEach((color, index) => {
    gradient.addColorStop(index / (colors.length - 1), color);
  });

  brush.fillStyle = gradient;
};

const contacts = (brush: Brush, board: Board) => {
  const colors = coating(board);

  for (const via of board.vias) {
    brush.save();
    brush.translate(via.x, via.y);
    hole(brush, via.drill + bevel, colors.rim);
    hole(brush, via.drill, colors.bore);
    brush.restore();
  }

  layer(brush, board.silk, colors.silk);

  for (const via of board.vias) {
    brush.save();
    brush.translate(via.x, via.y);
    const radius = via.drill / 2;
    const shade = brush.createRadialGradient(0, 0, 0, 0, 0, radius);

    const depression = via.tented ? '#140f0f66' : '#211612';

    shade.addColorStop(0, depression);
    shade.addColorStop(1, '#140f0f00');
    brush.fillStyle = shade;
    brush.fillRect(-radius, -radius, via.drill, via.drill);
    brush.restore();
  }

  for (const pad of board.parts.flatMap(surfacePads)) {
    brush.save();
    const tin = pad.drill ? silver : ['#939897', '#c4cac6', colors.metal, '#9ea39f'];
    const palette = colors.gold ? gold : tin;

    const outline = pathOf(exposedRings(pad));

    brush.clip(outline, 'evenodd');
    brush.translate(pad.x, pad.y);
    const reach = pad.width + pad.height;

    metal(brush, pad.height, palette);
    brush.fillRect(-reach, -reach, reach * 2, reach * 2);

    if (pad.slot) {
      brush.translate(-pad.x, -pad.y);
      brush.lineWidth = plating;
      brush.strokeStyle = '#474442';
      brush.stroke(pathOf([pad.slot]));
    } else if (pad.drill) {
      hole(brush, pad.drill + plating, '#474442');
    }

    brush.restore();
  }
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

const paint = (width: number, height: number, limit: number) => {
  const canvas = document.createElement('canvas');
  const resolution = Math.min(pixelsPerMillimetre, limit / Math.max(width, height));

  canvas.width = Math.ceil(width * resolution);
  canvas.height = Math.ceil(height * resolution);
  // Browsers can return an empty canvas from the GPU, after a large clip or once its process restarts.
  // Frequent reads keep the artwork in main memory, so every texture upload has it.
  const brush = canvas.getContext('2d', { willReadFrequently: true });

  if (!brush) {
    throw new Error('Missing canvas context');
  }

  brush.scale(canvas.width / width, canvas.height / height);

  return brush;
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
  const brush = paint(width, height, limit);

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
  const budget = 4096;
  const brush = paint(board.width, board.height, Math.min(budget, textureLimit));

  brush.clip(pathOf(board.outline), 'evenodd');

  return brush;
};

export const drawing = (board: Board, textureLimit: number, back: boolean): ImageData => {
  const brush = boardCanvas(board, textureLimit);

  brush.fillStyle = diagramInk.background;
  brush.fillRect(0, 0, board.width, board.height);
  layer(brush, board.copper, diagramInk.copper);
  brush.lineWidth = 0.045;
  brush.strokeStyle = diagramInk.outline;
  brush.font = 'bold 0.48px monospace';
  brush.textAlign = 'center';
  brush.textBaseline = 'middle';

  for (const part of board.parts) {
    const body = packageBody(part);

    for (const pad of boardviewPads(part)) {
      brush.save();
      brush.fillStyle = diagramInk.pad;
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

    brush.fillStyle = diagramInk.background;
    brush.fillRect(-labelWidth / 2, -labelHeight / 2, labelWidth, labelHeight);
    brush.fillStyle = diagramInk.reference;
    brush.fillText(part.reference, 0, 0);
    brush.restore();
  }

  // Keep the bytes for context recovery and release the temporary canvas backing store.
  const { width, height } = brush.canvas;
  const pixels = brush.getImageData(0, 0, width, height);

  brush.canvas.width = 0;

  return pixels;
};

export const finish = (board: Board, textureLimit: number): HTMLCanvasElement => {
  const brush = boardCanvas(board, textureLimit);
  const colors = coating(board);

  brush.fillStyle = colors.mask;
  brush.fillRect(0, 0, board.width, board.height);
  layer(brush, board.copper, colors.trace);
  brush.save();
  brush.clip(new Path2D(board.openings.join(' ')), 'evenodd');
  layer(brush, board.copper, colors.metal);
  brush.restore();
  contacts(brush, board);

  return brush.canvas;
};

// Red carries height, green roughness, blue metalness. Sample as linear data.
export const relief = (board: Board, limit: number): HTMLCanvasElement => {
  const budget = 2048;
  const brush = paint(board.width, board.height, Math.min(limit, budget));

  brush.fillStyle = '#248c08';
  brush.fillRect(0, 0, board.width, board.height);
  layer(brush, board.copper, '#527907');
  brush.save();
  brush.clip(new Path2D(board.openings.join(' ')), 'evenodd');
  layer(brush, board.copper, '#5947c5');
  brush.restore();
  layer(brush, board.silk, '#80bf00');

  return brush.canvas;
};
