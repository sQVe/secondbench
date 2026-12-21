import type { Board, Part } from '../../core/board.ts';
import { local, radians } from './geometry.ts';
import { packageBody } from './packages.ts';

type Brush = CanvasRenderingContext2D;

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
  for (const via of board.vias) {
    brush.save();
    brush.translate(via.x, via.y);
    hole(brush, via.drill + bevel, '#ac221d');
    hole(brush, via.drill, '#5e1714');
    brush.restore();
  }

  layer(brush, board.silk, '#fff7e9');

  for (const via of board.vias) {
    brush.save();
    brush.translate(via.x, via.y);
    const radius = via.drill / 2;
    const shade = brush.createRadialGradient(0, 0, 0, 0, 0, radius);

    const depression = via.tented ? '#50180e95' : '#211612';

    shade.addColorStop(0, depression);
    shade.addColorStop(1, '#50180e00');
    brush.fillStyle = shade;
    brush.fillRect(-radius, -radius, via.drill, via.drill);
    brush.restore();
  }

  for (const pad of board.parts.flatMap((part) => part.pads)) {
    brush.save();
    const colors = pad.drill ? silver : ['#939897', '#c4cac6', '#b5bab7', '#9ea39f'];

    const outline = pathOf(pad.outline);

    brush.clip(outline, 'evenodd');
    brush.translate(pad.x, pad.y);
    const reach = pad.width + pad.height;

    metal(brush, pad.height, colors);
    brush.fillRect(-reach, -reach, reach * 2, reach * 2);

    if (pad.drill) {
      hole(brush, pad.drill + plating, '#474442');
    }

    brush.restore();
  }
};

const sensor = (brush: Brush, size: number) => {
  metal(brush, size, ['#5e6062', '#d9d4c9', '#8b8b88', '#b4b1a9', '#55565a']);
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

  if (body.kind === 'socket') {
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

const packageSurface = (
  brush: Brush,
  part: Part,
  body: NonNullable<ReturnType<typeof packageBody>>,
) => {
  const passive = body.core > 0;

  brush.save();
  brush.translate(part.x, part.y);
  brush.rotate(-radians(part.angle));
  brush.translate(0, body.offset);
  const width = passive ? body.core : body.width;
  const height = body.height;

  brush.shadowColor = '#310603ce';
  const scale = brush.getTransform();
  const resolution = Math.hypot(scale.a, scale.b);
  const blurMillimetres = 0.125;
  const offsetMillimetres = 0.11;

  brush.shadowBlur = resolution * blurMillimetres;
  brush.shadowOffsetY = resolution * offsetMillimetres;
  metal(brush, height, ['#49474a', '#232327', '#141416']);
  brush.beginPath();
  brush.roundRect(-width / 2, -height / 2, width, height, bevel);
  brush.fill();
  brush.shadowColor = 'transparent';

  housing(brush, body);

  if (body.kind === 'sensor') {
    sensor(brush, width);
  }

  if (passive && body.kind !== 'resistor') {
    const colors =
      body.kind === 'led'
        ? ['#cdb490', '#f9f0d7', '#dc955e']
        : ['#ae8967', '#d7ba94', '#c8a47f', '#a37d5a'];

    const angle = radians(part.angle);
    const dx = -Math.sin(angle);
    const dy = Math.cos(angle);
    const reach = (Math.abs(dx) * width + Math.abs(dy) * height) / 2;
    const light = brush.createLinearGradient(-dx * reach, -dy * reach, dx * reach, dy * reach);

    colors.forEach((color, index) => {
      light.addColorStop(index / (colors.length - 1), color);
    });

    brush.fillStyle = light;
    brush.fillRect(-width / 2, -height / 2, width, height);
  }

  brush.restore();
};

const letterStyle = (body: NonNullable<ReturnType<typeof packageBody>>) => {
  if (body.core) {
    return { size: 0.55, width: 0.88, offset: 0, ink: '#e6e8df' };
  }

  if (body.kind === 'sensor') {
    return { size: 0.51, width: 2.6, offset: -1.96, ink: '#f5eedb' };
  }

  if (body.width < body.height) {
    return { size: 0.65, width: 1.94, offset: -0.12, ink: '#b9ad91' };
  }

  return { size: 0.91, width: 2.05, offset: 0.36, ink: '#a09f99' };
};

const lettering = (brush: Brush, board: Board) => {
  for (const mark of board.markings) {
    const part = board.parts.find((candidate) => candidate.reference === mark.reference);

    if (!part) {
      continue;
    }

    const body = packageBody(part);

    if (!body) {
      continue;
    }

    brush.save();
    brush.translate(part.x, part.y);
    const first = part.pads.find((pad) => pad.number === '1');

    if (mark.pinOne !== undefined && first) {
      brush.save();
      const angle = radians(part.angle);
      const pin = local(first, part, angle);

      brush.rotate(-angle);
      const signX = Math.sign(pin.x) || 1;
      const signY = Math.sign(pin.y) || 1;

      brush.scale(signX, signY);
      brush.translate(body.width / 2 - pinWidth, body.height / 2 - pinWidth);
      pinOne(brush, mark.pinOne);
      brush.restore();
    }

    brush.rotate(radians(mark.angle));
    const style = letterStyle(body);

    brush.font = 'bold ' + style.size + 'px monospace';
    brush.textAlign = 'center';
    brush.textBaseline = 'middle';
    brush.fillStyle = style.ink;
    brush.fillText(mark.text, 0, style.offset, style.width);
    brush.restore();
  }
};

const bodies = (brush: Brush, board: Board) => {
  for (const part of board.parts) {
    const body = packageBody(part);

    if (body) {
      packageSurface(brush, part, body);
    }
  }
};

export const finish = (board: Board, textureLimit: number): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');

  const budget = 4096;

  const resolution = Math.min(
    pixelsPerMillimetre,
    Math.min(budget, textureLimit) / Math.max(board.width, board.height),
  );

  canvas.width = Math.ceil(board.width * resolution);
  canvas.height = Math.ceil(board.height * resolution);
  const brush = canvas.getContext('2d');

  if (!brush) {
    throw new Error('Missing canvas context');
  }

  brush.scale(canvas.width / board.width, canvas.height / board.height);
  brush.clip(pathOf(board.outline), 'evenodd');
  brush.fillStyle = '#aa1715';
  brush.fillRect(0, 0, board.width, board.height);
  layer(brush, board.copper, '#d32e26');
  const light = brush.createLinearGradient(0, 0, board.width, board.height);

  light.addColorStop(0, '#ffb79230');
  light.addColorStop(1, '#4e001133');
  brush.fillStyle = light;
  brush.fillRect(0, 0, board.width, board.height);
  contacts(brush, board);
  bodies(brush, board);
  lettering(brush, board);

  return canvas;
};
