import type { Board } from '../../src/core/board.ts';
import { framing } from '../../src/ui/render/navigation.ts';
import { surface } from '../../src/ui/render/surface.ts';
import type { Display } from '../../src/ui/render/surface.ts';

interface View {
  readonly mode: Display['mode'];
  readonly back: boolean;
  readonly inked: number;
  readonly colors: number;
  readonly ms: number;
  readonly errors: readonly string[];
  readonly png: string;
}

const size = { width: 1000, height: 700 };
const orbit = { tilt: 0.66, turn: 0.28 };
const lighting = { brightness: 100, reflection: 80, angle: 0 };
const modes = ['Microscope', 'Boardview', '3D'] as const;
const sides = modes.flatMap((mode) => [false, true].map((back) => ({ mode, back })));
const maximumFrames = 100;
const channels = 4;
const visibleAlpha = 8;
const colorShift = 4;

const encode = (pixels: Uint8Array, width: number, height: number) => {
  const canvas = document.createElement('canvas');
  const image = new ImageData(width, height);
  const row = width * channels;

  // WebGL reads rows from the bottom.
  for (let y = 0; y < height; y += 1) {
    image.data.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row);
  }

  Object.assign(canvas, { width, height }).getContext('2d')?.putImageData(image, 0, 0);

  return canvas.toDataURL('image/png');
};

export const inspect = (pixels: Uint8Array): Pick<View, 'inked' | 'colors' | 'errors'> => {
  const colors = new Set<string>();
  let inked = 0;

  for (let i = 0; i < pixels.length; i += channels) {
    const [red = 0, green = 0, blue = 0, alpha = 0] = pixels.subarray(i, i + channels);

    if (alpha > visibleAlpha) {
      inked += 1;
      const color = [red, green, blue].map((value) => value >> colorShift);

      colors.add(color.join(' '));
    }
  }

  return {
    inked: inked / (pixels.length / channels),
    colors: colors.size,
    errors: inked === 0 ? ['Empty image'] : [],
  };
};

/** Draw all six views of one board with the product renderer and read each result back. */
export const draw = async (board: Board): Promise<View[]> => {
  const target = surface(board);
  const frames = framing(board);

  document.body.append(target.canvas);
  target.resize(size.width, size.height);
  const gl = target.canvas.getContext('webgl2');

  if (!gl) {
    throw new Error('No WebGL context');
  }

  const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
  const pixels = new Uint8Array(width * height * channels);

  const settle = async (frame = 0): Promise<boolean> => {
    if (target.settled() || frame === maximumFrames) {
      return target.settled();
    }

    await new Promise(requestAnimationFrame);

    return settle(frame + 1);
  };

  const capture = async (mode: Display['mode'], back: boolean) => {
    const start = performance.now();
    const display = { mode, back, linked: true, fit: 0, net: '', probe: null, lighting };

    target.draw(frames.frame(mode, size), display, orbit);
    const settled = await settle();

    pixels.fill(0);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const code = gl.getError();
    const ms = Math.round(performance.now() - start);
    const seen = inspect(pixels);

    const errors = [
      ...(settled ? [] : ['Still drawing after 100 frames']),
      ...(code === gl.NO_ERROR ? [] : [`GL error ${code}`]),
      ...(gl.isContextLost() ? ['Context lost'] : []),
      ...seen.errors,
    ];

    return { mode, back, ...seen, ms, errors, png: encode(pixels, width, height) };
  };

  const captureAll = async ([next, ...rest]: typeof sides): Promise<View[]> => {
    if (!next) {
      return [];
    }

    const view = await capture(next.mode, next.back);

    return [view, ...(await captureAll(rest))];
  };

  return captureAll(sides);
};
