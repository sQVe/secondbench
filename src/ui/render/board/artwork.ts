import type { Board, Pad } from '../../../core/board.ts';
import type { coating } from './coating.ts';

type Brush = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

type MakeBrush<Kind extends Brush> = (width: number, height: number) => Kind | null;

type Land = Face['lands'][number];

type Colors = Pick<
  ReturnType<typeof coating>,
  'mask' | 'trace' | 'silk' | 'rim' | 'bore' | 'metal' | 'gold'
>;

/** One side of a board, with only what its artwork needs. It must survive a structured clone. */
export interface Face extends Pick<
  Board,
  'width' | 'height' | 'outline' | 'copper' | 'openings' | 'silk' | 'vias'
> {
  readonly lands: readonly (Pick<Pad, 'x' | 'y' | 'height' | 'drill'> & {
    readonly rings: Pad['outline'];
    readonly slot: Pad['slot'] | undefined;
  })[];
  readonly colors: Colors;
}

/** Texture rows from the bottom up, as WebGL stores them. */
interface Pixels {
  readonly data: Uint8Array<ArrayBuffer>;
  readonly width: number;
  readonly height: number;
}

/** The color map holds what the eye sees. The relief map holds height, roughness and metalness. */
export interface Artwork {
  readonly finish: Pixels;
  readonly relief: Pixels;
}

// Browsers can return an empty canvas from the GPU, after a large clip or once its process restarts.
// Frequent reads keep the artwork in main memory, so every texture upload has it.
export const inMemory: CanvasRenderingContext2DSettings = { willReadFrequently: true };

/** Longest side of the color map in pixels. */
export const artworkBudget = 4096;

const reliefBudget = 2048;
const pixelsPerMillimetre = 144;
const channels = 4;

export const plating = 0.07;
export const bevel = 0.15;
const platingInk = '#474442';
const gold = ['#83531b', '#d9a146', '#fff2bc', '#b48632', '#eacd7b'];
const silver = ['#555459', '#c3c0b9', '#fffef2', '#918e8d', '#e4dfd4', '#696667'];

export const pathOf = (rings: Board['outline']): Path2D => {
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

export const hole = (brush: Brush, diameter: number, color: string): void => {
  brush.fillStyle = color;
  brush.beginPath();
  brush.arc(0, 0, diameter / 2, 0, 2 * Math.PI);
  brush.fill();
};

const metal = (brush: Brush, land: Land, colors: readonly string[]) => {
  const gradient = brush.createLinearGradient(
    0,
    land.y - land.height / 2,
    0,
    land.y + land.height / 2,
  );

  colors.forEach((color, index) => {
    gradient.addColorStop(index / (colors.length - 1), color);
  });

  return gradient;
};

const joined = (paths: readonly string[]) => new Path2D(paths.join(' '));

const layer = (brush: Brush, paths: readonly string[], color: string) => {
  brush.fillStyle = color;
  brush.fill(joined(paths), 'evenodd');
};

const around = ({ width, height }: Face, shape: Path2D) => {
  const rest = new Path2D();

  rest.rect(-1, -1, width + 2, height + 2);
  rest.addPath(shape);

  return rest;
};

// Erase all but a shape. A canvas outside the page cuts a clip without smooth edges. Chrome skips a
// `destination-in` fill of an empty shape, which would keep everything.
const keep = (brush: Brush, face: Face, shape: Path2D) => {
  brush.globalCompositeOperation = 'destination-out';
  brush.fillStyle = '#000';
  brush.fill(around(face, shape), 'evenodd');
};

// Paint from the top layer down.
const base = (brush: Brush, face: Face, colors: { metal: string; trace: string; mask: string }) => {
  layer(brush, face.copper, colors.metal);
  keep(brush, face, joined(face.openings));
  brush.globalCompositeOperation = 'destination-over';
  layer(brush, face.copper, colors.trace);
  brush.fillStyle = colors.mask;
  brush.fillRect(0, 0, face.width, face.height);
  brush.globalCompositeOperation = 'source-over';
};

// The exposed copper can end inside the plating or cross it, so only a separate canvas can cut the
// plating without touching the finish around it.
const plate = (brush: Brush, tile: Brush, face: Face, land: Land, exposed: Path2D) => {
  const { x, y, drill, slot = [] } = land;
  const reach = drill / 2 + plating;
  const xs = [x, ...slot.map((point) => point.x)];
  const ys = [y, ...slot.map((point) => point.y)];
  const across = brush.canvas.width / face.width;
  const down = brush.canvas.height / face.height;
  const left = Math.floor((Math.min(...xs) - reach) * across);
  const top = Math.floor((Math.min(...ys) - reach) * down);

  // A new size also clears the canvas and resets its state.
  tile.canvas.width = Math.ceil((Math.max(...xs) + reach) * across) - left;
  tile.canvas.height = Math.ceil((Math.max(...ys) + reach) * down) - top;
  tile.setTransform(across, 0, 0, down, -left, -top);

  if (land.slot) {
    tile.lineWidth = plating;
    tile.strokeStyle = platingInk;
    tile.stroke(pathOf([land.slot]));
  } else {
    tile.translate(x, y);
    hole(tile, drill + plating, platingInk);
    tile.translate(-x, -y);
  }

  keep(tile, face, exposed);
  brush.save();
  brush.resetTransform();
  brush.drawImage(tile.canvas, left, top);
  brush.restore();
};

const contacts = (brush: Brush, tile: Brush, face: Face) => {
  const { vias, silk, lands, colors } = face;

  for (const via of vias) {
    brush.save();
    brush.translate(via.x, via.y);
    hole(brush, via.drill + bevel, colors.rim);
    hole(brush, via.drill, colors.bore);
    brush.restore();
  }

  layer(brush, silk, colors.silk);

  for (const via of vias) {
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

  for (const land of lands) {
    const tin = land.drill ? silver : ['#939897', '#c4cac6', colors.metal, '#9ea39f'];
    const palette = colors.gold ? gold : tin;

    const exposed = pathOf(land.rings);

    brush.fillStyle = metal(brush, land, palette);
    brush.fill(exposed, 'evenodd');

    if (land.drill) {
      plate(brush, tile, face, land, exposed);
    }
  }
};

const open = <Kind extends Brush>(makeBrush: MakeBrush<Kind>, width: number, height: number) => {
  const brush = makeBrush(width, height);

  if (!brush) {
    throw new Error('Missing canvas context');
  }

  return brush;
};

export const prepare = <Kind extends Brush>(
  { width, height }: { readonly width: number; readonly height: number },
  limit: number,
  makeBrush: MakeBrush<Kind>,
): Kind => {
  const resolution = Math.min(pixelsPerMillimetre, limit / Math.max(width, height));
  const brush = open(makeBrush, Math.ceil(width * resolution), Math.ceil(height * resolution));

  brush.scale(brush.canvas.width / width, brush.canvas.height / height);

  return brush;
};

// WebGL can flip rows during an upload, but the browser then converts the whole image on the page's
// thread.
const takeRows = (brush: Brush): Pixels => {
  const { width, height } = brush.canvas;
  const pixels = new Uint8Array(brush.getImageData(0, 0, width, height).data.buffer);
  const row = width * channels;
  const spare = new Uint8Array(row);

  brush.canvas.width = 0;

  for (let top = 0, bottom = height - 1; top < bottom; top++, bottom--) {
    spare.set(pixels.subarray(top * row, (top + 1) * row));
    pixels.copyWithin(top * row, bottom * row, (bottom + 1) * row);
    pixels.set(spare, bottom * row);
  }

  return { data: pixels, width, height };
};

const finish = (brush: Brush, tile: Brush, face: Face) => {
  base(brush, face, face.colors);
  contacts(brush, tile, face);
  keep(brush, face, pathOf(face.outline));
};

// Red carries height, green roughness, blue metalness. Sample as linear data.
const relief = (brush: Brush, face: Face) => {
  base(brush, face, { metal: '#5947c5', trace: '#527907', mask: '#248c08' });
  layer(brush, face.silk, '#80bf00');
};

/** Paint both maps of one side. Each canvas is read and released before the next one opens. */
export const paint = (face: Face, limit: number, makeBrush: MakeBrush<Brush>): Artwork => {
  const map = (budget: number, draw: (brush: Brush) => void) => {
    const brush = prepare(face, Math.min(limit, budget), makeBrush);

    draw(brush);

    return takeRows(brush);
  };

  return {
    finish: map(artworkBudget, (brush) => {
      finish(brush, open(makeBrush, 1, 1), face);
    }),
    relief: map(reliefBudget, (brush) => {
      relief(brush, face);
    }),
  };
};
