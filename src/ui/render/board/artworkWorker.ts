import { inMemory, paint } from './artwork.ts';
import type { Face } from './artwork.ts';

const brush = (width: number, height: number) =>
  new OffscreenCanvas(width, height).getContext('2d', inMemory);

// The first canvas and the first message both need the page's thread. Have them before the page hears
// that it may start its own long work.
brush(1, 1)?.getImageData(0, 0, 1, 1);

globalThis.addEventListener('message', ({ data }: MessageEvent<{ face: Face; limit: number }>) => {
  globalThis.postMessage('started', { transfer: [] });

  const artwork = paint(data.face, data.limit, brush);
  const transfer = [artwork.finish.data.buffer, artwork.relief.data.buffer];

  globalThis.postMessage(artwork, { transfer });
});
