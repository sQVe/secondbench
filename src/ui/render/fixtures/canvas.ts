import type { Board } from '../../../core/board.ts';

type Ring = Board['outline'][number];

type Color = readonly [number, number, number, number];

interface Transform {
  readonly a: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

const identity: Transform = { a: 1, d: 1, e: 0, f: 0 };
const corners = 64;
const channels = 4;
const opaque = 255;

const crosses = (ring: Ring, x: number, y: number) =>
  ring.filter((point, index) => {
    const next = ring[(index + 1) % ring.length] ?? point;

    return (
      point.y > y !== next.y > y &&
      x < ((next.x - point.x) * (y - point.y)) / (next.y - point.y) + point.x
    );
  }).length;

const toEdge = (ring: Ring, x: number, y: number) =>
  Math.min(
    ...ring.map((point, index) => {
      const next = ring[(index + 1) % ring.length] ?? point;
      const [dx, dy] = [next.x - point.x, next.y - point.y];
      const along = ((x - point.x) * dx + (y - point.y) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.min(1, Math.max(0, along));

      return Math.hypot(point.x + t * dx - x, point.y + t * dy - y);
    }),
  );

/** A path of straight lines. It reads the `M x y L x y Z` paths that the importer writes. */
export class FlatPath {
  readonly rings: { x: number; y: number }[][] = [];

  constructor(source = '') {
    for (const ring of source.split('M').slice(1)) {
      const values = ring.match(/-?[\d.]+/gu)?.map(Number) ?? [];

      this.rings.push(
        values.flatMap((x, index) => (index % 2 === 0 ? [{ x, y: values[index + 1] ?? 0 }] : [])),
      );
    }
  }

  moveTo(x: number, y: number): void {
    this.rings.push([{ x, y }]);
  }

  lineTo(x: number, y: number): void {
    this.rings.at(-1)?.push({ x, y });
  }

  closePath(): void {
    this.lineTo(this.rings.at(-1)?.[0]?.x ?? 0, this.rings.at(-1)?.[0]?.y ?? 0);
  }

  rect(x: number, y: number, width: number, height: number): void {
    this.rings.push([
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ]);
  }

  addPath(path: FlatPath): void {
    this.rings.push(...path.rings);
  }
}

const parse = (color: string): Color => {
  const [red = 0, green = 0, blue = 0, alpha = opaque] = (color.slice(1).match(/../gu) ?? []).map(
    (part) => Number.parseInt(part, 16),
  );

  return [red, green, blue, alpha / opaque];
};

/** Straight-alpha compositing of one pixel. */
const blend = (mode: string, below: Color, above: Color): Color => {
  if (mode === 'destination-out') {
    return [below[0], below[1], below[2], below[3] * (1 - above[3])];
  }

  if (mode === 'destination-in') {
    return [below[0], below[1], below[2], below[3] * above[3]];
  }

  const [top, bottom] = mode === 'destination-over' ? [below, above] : [above, below];
  const alpha = top[3] + bottom[3] * (1 - top[3]);
  const share = alpha === 0 ? 0 : top[3] / alpha;
  const mix = (index: 0 | 1 | 2) => top[index] * share + bottom[index] * (1 - share);

  return [mix(0), mix(1), mix(2), alpha];
};

const gradient = () => {
  const stops: string[] = [];

  return {
    addColorStop: (_: number, color: string) => stops.push(color),
    toString: () => stops.at(-1) ?? '',
  };
};

/**
 * A canvas that decides each pixel at its center, without smooth edges. Gradients show their last
 * color. Like Chrome, it ignores a fill without any area, whatever the composite mode.
 */
export const flatBrush = (width: number, height: number): CanvasRenderingContext2D => {
  let pixels: Color[] = [];
  let size = { width, height };
  let transform = identity;
  let current = new FlatPath();
  const saved: Transform[] = [];

  const reset = () => {
    pixels = Array.from({ length: size.width * size.height }, (): Color => [0, 0, 0, 0]);
    transform = identity;
  };

  reset();

  const canvas = {
    get width() {
      return size.width;
    },
    set width(value) {
      size = { ...size, width: value };
      reset();
    },
    get height() {
      return size.height;
    },
    set height(value) {
      size = { ...size, height: value };
      reset();
    },
    at: (x: number, y: number) => pixels[y * size.width + x],
  };

  const cover = (color: string, covers: (x: number, y: number) => boolean) => {
    const above = parse(color);
    const { a, d, e, f } = transform;

    const hits = pixels.map((_, index) =>
      covers(((index % size.width) + 0.5 - e) / a, (Math.floor(index / size.width) + 0.5 - f) / d),
    );

    if (hits.includes(true)) {
      const mode = brush.globalCompositeOperation;
      const clear: Color = [0, 0, 0, 0];

      pixels = pixels.map((below, index) => {
        const paint = hits[index] === true ? above : clear;

        return paint === above || mode === 'destination-in' ? blend(mode, below, paint) : below;
      });
    }
  };

  const paintPath = (path: FlatPath) => {
    cover(String(brush.fillStyle), (x, y) => {
      const crossings = path.rings.map((ring) => crosses(ring, x, y));

      return crossings.reduce((sum, count) => sum + count, 0) % 2 === 1;
    });
  };

  const brush = {
    canvas,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000000' as unknown,
    strokeStyle: '#000000',
    lineWidth: 1,
    save: () => saved.push(transform),
    restore: () => {
      transform = saved.pop() ?? identity;
    },
    resetTransform: () => {
      transform = identity;
    },
    setTransform: (a: number, _b: number, _c: number, d: number, e: number, f: number) => {
      transform = { a, d, e, f };
    },
    scale: (x: number, y: number) => {
      transform = { ...transform, a: transform.a * x, d: transform.d * y };
    },
    translate: (x: number, y: number) => {
      const { a, d, e, f } = transform;

      transform = { a, d, e: e + a * x, f: f + d * y };
    },
    createLinearGradient: gradient,
    createRadialGradient: gradient,
    beginPath: () => {
      current = new FlatPath();
    },
    arc: (x: number, y: number, radius: number) => {
      current.rings.push(
        Array.from({ length: corners }, (_, index) => {
          const angle = (index / corners) * 2 * Math.PI;

          return { x: x + radius * Math.cos(angle), y: y + radius * Math.sin(angle) };
        }),
      );
    },
    fill: (path = current) => {
      paintPath(path);
    },
    fillRect: (x: number, y: number, across: number, down: number) => {
      const path = new FlatPath();

      path.rect(x, y, across, down);
      paintPath(path);
    },
    stroke: (path: FlatPath) => {
      cover(brush.strokeStyle, (x, y) =>
        path.rings.some((ring) => toEdge(ring, x, y) <= brush.lineWidth / 2),
      );
    },
    drawImage: (image: typeof canvas, left: number, top: number) => {
      pixels = pixels.map((below, index) => {
        const x = (index % size.width) - left;
        const y = Math.floor(index / size.width) - top;
        const above = x >= 0 && x < image.width ? image.at(x, y) : undefined;

        return above ? blend('source-over', below, above) : below;
      });
    },
    getImageData: () => ({
      data: Uint8ClampedArray.from(
        pixels.flatMap(([red, green, blue, alpha]) => [red, green, blue, alpha * opaque]),
      ),
    }),
  };

  return brush as unknown as CanvasRenderingContext2D;
};

/** The color at a board position, in rows that run from the bottom up. */
export const sample = (
  { data, width, height }: { data: Uint8Array; width: number; height: number },
  board: { width: number; height: number },
  x: number,
  y: number,
): readonly number[] => {
  const column = Math.floor((x / board.width) * width);
  const row = height - 1 - Math.floor((y / board.height) * height);
  const start = (row * width + column) * channels;

  return [...data.subarray(start, start + channels)];
};
