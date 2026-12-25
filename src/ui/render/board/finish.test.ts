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
  /** What was drawn as a dashed line, a frame or a label, in order. */
  readonly strokes: string[] = [];

  getContext(_kind: string, settings?: CanvasRenderingContext2DSettings) {
    this.onGpu = settings?.willReadFrequently !== true;

    const answers: Record<string, unknown> = {
      canvas: this,
      createLinearGradient: () => ({ addColorStop: vi.fn<() => void>() }),
      createRadialGradient: () => ({ addColorStop: vi.fn<() => void>() }),
      measureText: () => ({ width: 1 }),
      setLineDash: () => this.strokes.push('dash'),
      strokeRect: () => this.strokes.push('frame'),
      fillText: () => this.strokes.push('label'),
      getImageData: (_x: number, _y: number, width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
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

it('draws a dashed outline over the label of a part that the AI was unsure about', () => {
  const size = { width: 4, height: 4, offsetX: 0, offset: 0 };
  const fit = { kind: 'chip', evidence: 'fabrication', corrected: true, ...size } as const;
  const { pads, ...part } = board.parts[0] ?? { pads: [] };

  const strokes = (change: Partial<NonNullable<Board['parts'][number]['fit']>>) => {
    const chip = { ...part, pads, mounted: true, models: [], fit: { ...fit, ...change } };

    drawing({ ...board, parts: [chip as Board['parts'][number]] }, maxTexture, false);

    return canvases.pop()?.strokes;
  };

  expect(strokes({ confidence: 0.6 })).toEqual(['label', 'dash', 'frame']);
  expect(strokes({ confidence: 0.9 })).toEqual(['frame', 'label']);
  expect(strokes({})).toEqual(['frame', 'label']);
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
