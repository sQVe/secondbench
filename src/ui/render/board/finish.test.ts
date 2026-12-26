import { expect, it } from '@effect/vitest';
import { afterEach, beforeEach, vi } from 'vitest';

import board from '../../../../boards/gm702b/board.json';
import type { Board } from '../../../core/board.ts';
import { packageBody } from '../parts/packages.ts';
import { paint } from './artwork.ts';
import { artworkFace, drawing, packagePrint, pageBrush } from './finish.ts';

const maxTexture = 16_384;

const canvases: FakeCanvas[] = [];

/** Holds artwork only where a browser does: a canvas on the GPU can come back empty. */
class FakeCanvas {
  width = 0;
  height = 0;
  onGpu = true;

  read(_x: number, _y: number, width: number, height: number) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }

  getContext(_kind: string, settings?: CanvasRenderingContext2DSettings) {
    this.onGpu = settings?.willReadFrequently !== true;

    const answers: Record<string, unknown> = {
      canvas: this,
      createLinearGradient: () => ({ addColorStop: vi.fn<() => void>() }),
      createRadialGradient: () => ({ addColorStop: vi.fn<() => void>() }),
      measureText: () => ({ width: 1 }),
      getImageData: this.read,
    };

    return new Proxy(answers, {
      get: (target, key: string) => target[key] ?? vi.fn<() => void>(),
    });
  }
}

beforeEach(() => {
  canvases.length = 0;

  vi.stubGlobal(
    'Path2D',
    class {
      moveTo = vi.fn<() => void>();
      lineTo = vi.fn<() => void>();
      closePath = vi.fn<() => void>();
      rect = vi.fn<() => void>();
      addPath = vi.fn<() => void>();
    },
  );

  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = new FakeCanvas();

      canvases.push(canvas);

      return canvas;
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const sized = (width: number, height: number): Board => ({ ...board, width, height });

it.each([
  { shape: 'nearly square and large', width: 61.5, height: 70.96 },
  { shape: 'square and large', width: 100, height: 100 },
  { shape: 'small', width: 10, height: 8 },
])('keeps the artwork of a $shape board out of GPU canvases', ({ width, height }) => {
  const layout = sized(width, height);

  paint(artworkFace(layout, false), maxTexture, pageBrush);
  drawing(layout, maxTexture, false);

  expect(canvases.map((canvas) => canvas.onGpu)).toEqual([false, false, false, false]);
});

it('keeps package markings out of GPU canvases', () => {
  const part = board.parts.find((candidate) => packageBody(candidate));
  const body = part && packageBody(part);

  if (!body) {
    throw new Error('Missing package');
  }

  packagePrint(part, body, undefined, false);

  expect(canvases.map((canvas) => canvas.onGpu)).toEqual([false]);
});

it.each([
  { shape: 'large', width: 61.5, height: 70.96, limit: maxTexture, pixels: [3550, 4096] },
  { shape: 'square', width: 100, height: 100, limit: maxTexture, pixels: [4096, 4096] },
  { shape: 'slender', width: 200, height: 4, limit: maxTexture, pixels: [4096, 82] },
  { shape: 'small', width: 10, height: 8, limit: maxTexture, pixels: [1440, 1152] },
  { shape: 'limited', width: 61.5, height: 70.96, limit: 2048, pixels: [1775, 2048] },
])('draws a $shape board at full detail', ({ width, height, limit, pixels }) => {
  const { width: across, height: down } = drawing(sized(width, height), limit, false);

  const { width: faceAcross, height: faceDown } = paint(
    artworkFace(sized(width, height), false),
    limit,
    pageBrush,
  ).finish;

  expect([across, down]).toEqual(pixels);
  expect([faceAcross, faceDown]).toEqual(pixels);
});

it('keeps the original diagram colors and packs metal coverage into alpha', () => {
  const colors = new Uint8ClampedArray([18, 36, 44, 255, 38, 84, 100, 255, 231, 185, 112, 255]);
  const coverage = new Uint8ClampedArray([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
  const read = vi.spyOn(FakeCanvas.prototype, 'read');

  try {
    read.mockReturnValueOnce({ width: 3, height: 1, data: colors });
    read.mockReturnValueOnce({ width: 3, height: 1, data: coverage });
    const pixels = drawing(sized(3, 1), 3, false);
    expect([...pixels.data]).toEqual([18, 36, 44, 0, 38, 84, 100, 128, 231, 185, 112, 255]);
  } finally {
    read.mockRestore();
  }
});
