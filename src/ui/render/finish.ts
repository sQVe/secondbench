import { board, estimatedBody } from './geometry.ts';

type Brush = CanvasRenderingContext2D;

const pixelsPerMillimetre = 144;
const plating = 0.07;
const lidHalf = 1.16;
const lidWidth = 2.32;
const portOffset = 0.65;
const portRim = 0.36;
const portDiameter = 0.29;
const chipHeight = 0.8;
const halfHeight = 0.4;
const termination = 0.28;
const halfCore = 0.52;
const coreWidth = 1.04;

const stroke = (brush: Brush, lines: typeof board.tracks, color: string) => {
  brush.lineCap = 'round';
  brush.strokeStyle = color;

  for (const line of lines) {
    brush.lineWidth = line.width;
    brush.beginPath();
    brush.moveTo(line.start.x, line.start.y);
    brush.lineTo(line.end.x, line.end.y);
    brush.stroke();
  }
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
    hole(brush, via.size, '#479373');
    hole(brush, via.drill, '#132f28');
    brush.restore();
  }

  for (const pad of board.parts.flatMap((part) => part.pads)) {
    brush.save();
    brush.translate(pad.x, pad.y);

    const colors = pad.drill
      ? ['#a26929', '#ffdd8b', '#e2ac50', '#fff2ab', '#a96d28']
      : ['#67696a', '#fff', '#acb3af', '#e3e1d9', '#595f63'];

    metal(brush, pad.height, colors);
    brush.beginPath();
    brush.roundRect(-pad.width / 2, -pad.height / 2, pad.width, pad.height, pad.radius);
    brush.fill();

    if (pad.drill) {
      hole(brush, pad.drill + plating, '#845626');
    }

    brush.restore();
  }
};

const bodies = (brush: Brush) => {
  for (const part of board.parts) {
    const body = estimatedBody(part);

    if (!body) {
      continue;
    }

    brush.save();
    brush.translate(part.x, part.y);
    brush.shadowColor = '#001913cc';
    brush.shadowBlur = 14;
    brush.shadowOffsetY = 12;
    metal(brush, body.height, ['#676967', '#323235', '#14181b']);
    brush.fillRect(-body.width / 2, -body.height / 2, body.width, body.height);
    brush.shadowColor = 'transparent';

    if (part.package.startsWith('Package_LGA:')) {
      metal(brush, body.height, ['#777e83', '#eef0ec', '#a9aeb0', '#d3d7d2', '#777d80']);
      brush.fillRect(-lidHalf, -lidHalf, lidWidth, lidWidth);
      brush.translate(-portOffset, -portOffset);
      hole(brush, portRim, '#eff0ec');
      hole(brush, portDiameter, '#232526');
    } else {
      metal(brush, body.height, ['#999', '#fafafa', '#c1c5c6', '#727579']);
      brush.fillRect(-chipHeight, -halfHeight, termination, chipHeight);
      brush.fillRect(halfCore, -halfHeight, termination, chipHeight);

      if (part.package.startsWith('Capacitor')) {
        metal(brush, body.height, ['#95613b', '#e3ba84', '#af8052', '#78502f']);
        brush.fillRect(-halfCore, -halfHeight, coreWidth, chipHeight);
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
  const mask = brush.createLinearGradient(0, 0, board.width, board.height);

  mask.addColorStop(0, '#28755a');
  mask.addColorStop(1, '#0c493c');
  brush.fillStyle = mask;
  brush.fillRect(0, 0, board.width, board.height);
  stroke(brush, board.tracks, '#398568');
  stroke(brush, board.silk, '#eeeeda');
  brush.fillStyle = '#eeeeda';
  brush.textBaseline = 'middle';

  for (const label of board.labels) {
    brush.textAlign = label.left ? 'left' : 'center';
    brush.font = 'bold ' + label.height + 'px monospace';
    brush.fillText(label.label, label.x, label.y);
  }

  contacts(brush);
  bodies(brush);

  return canvas;
};
