import { board, estimatedBody } from './geometry.ts';

type Brush = CanvasRenderingContext2D;

const pixelsPerMillimetre = 144;
const plating = 0.07;
const degrees = 180;
const portSpacing = 1.2;
const portDiameter = 0.56;
const bevel = 0.15;
const pinWidth = 0.32;
const termination = 0.28;
const coreWidth = 1.04;
const silver = ['#555459', '#c3c0b9', '#fffef2', '#918e8d', '#e4dfd4', '#696667'];

const layer = (brush: Brush, paths: string[], color: string) => {
  const outline = new Path2D(paths.join(' '));

  brush.save();
  brush.clip(outline, 'evenodd');
  brush.fillStyle = color;
  brush.fillRect(0, 0, board.width, board.height);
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

const contacts = (brush: Brush) => {
  for (const via of board.vias) {
    brush.save();
    brush.translate(via.x, via.y);
    hole(brush, via.drill + bevel, '#ac221d');
    hole(brush, via.drill, '#5e1714');
    brush.restore();
  }

  for (const pad of board.parts.flatMap((part) => part.pads)) {
    brush.save();
    brush.translate(pad.x, pad.y);

    const colors = pad.drill ? silver : ['#67696a', '#fff', '#acb3af', '#e3e1d9', '#595f63'];

    metal(brush, pad.height, colors);
    brush.beginPath();
    brush.roundRect(-pad.width / 2, -pad.height / 2, pad.width, pad.height, pad.radius);
    brush.fill();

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

const housing = (brush: Brush, body: NonNullable<ReturnType<typeof estimatedBody>>) => {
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

  if (body.kind === 'chip') {
    brush.translate(width / 2 - pinWidth, height / 2 - pinWidth);
    hole(brush, pinWidth, '#111114');
  }
};

const bodies = (brush: Brush) => {
  for (const part of board.parts) {
    const body = estimatedBody(part);

    if (!body || !part.estimatedBody) {
      continue;
    }

    brush.save();
    brush.translate(body.x, body.y);
    const passive = ['resistor', 'led', 'capacitor'].includes(body.kind);

    if (passive) {
      brush.rotate((-part.angle * Math.PI) / degrees);
    }

    const width = passive ? part.estimatedBody.width : body.width;
    const height = passive ? part.estimatedBody.height : body.height;

    brush.shadowColor = '#310603ce';
    brush.shadowBlur = 18;
    brush.shadowOffsetY = 16;
    metal(brush, height, ['#49474a', '#232327', '#141416']);
    brush.beginPath();
    brush.roundRect(-width / 2, -height / 2, width, height, bevel);
    brush.fill();
    brush.shadowColor = 'transparent';

    housing(brush, body);

    if (body.kind === 'sensor') {
      sensor(brush, width);
    }

    if (passive) {
      metal(brush, height, silver);
      brush.fillRect(-width / 2, -height / 2, termination, height);
      brush.fillRect(width / 2 - termination, -height / 2, termination, height);

      if (body.kind !== 'resistor') {
        const colors =
          body.kind === 'led'
            ? ['#cdb490', '#f9f0d7', '#dc955e']
            : ['#95613b', '#e3ba84', '#af8052', '#78502f'];

        metal(brush, height, colors);
        brush.fillRect(-coreWidth / 2, -height / 2, coreWidth, height);
      }
    }

    brush.restore();
  }
};

export const finish = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');

  canvas.width = board.width * pixelsPerMillimetre;
  canvas.height = board.height * pixelsPerMillimetre;
  const brush = canvas.getContext('2d');

  if (!brush) {
    throw new Error('Missing canvas context');
  }

  brush.scale(pixelsPerMillimetre, pixelsPerMillimetre);
  brush.fillStyle = '#aa1715';
  brush.fillRect(0, 0, board.width, board.height);
  layer(brush, board.copper, '#d32e26');
  const light = brush.createLinearGradient(0, 0, board.width, board.height);

  light.addColorStop(0, '#ffb79230');
  light.addColorStop(1, '#4e001133');
  brush.fillStyle = light;
  brush.fillRect(0, 0, board.width, board.height);
  layer(brush, board.silk, '#fff7e9');
  contacts(brush);
  bodies(brush);

  return canvas;
};
