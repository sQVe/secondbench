const sampler = 0x8b_5e;
const maps = ['dfgLUT', 'map', 'bumpMap', 'envMap', 'tDiffuse', 'depthMap'];

/**
 * Runs the real three.js resource tracking without a GPU. Like a browser, it ignores deletes while
 * the context is lost and rejects handles from before the loss once it is restored.
 */
export const fakeContext = (): {
  canvas: HTMLCanvasElement;
  context: WebGL2RenderingContext;
  rejected: string[];
  lose: () => void;
  restore: () => void;
} => {
  const owners = new WeakMap<WeakKey, number>();
  const rejected: string[] = [];
  let generation = 0;
  let lost = false;

  const create = () => {
    const handle = {};

    owners.set(handle, generation);

    return handle;
  };

  const remove = (name: string) => (handle: WeakKey | null) => {
    if (!lost && handle && owners.get(handle) !== generation) {
      rejected.push(name);
    }
  };

  const answers: Record<string, unknown> = {
    drawingBufferWidth: 1,
    drawingBufferHeight: 1,
    isContextLost: () => lost,
    getContextAttributes: () => ({}),
    getExtension: () => null,
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    getActiveUniform: (_program: unknown, index: number) => ({
      name: maps[index],
      type: sampler,
      size: 1,
    }),
    getActiveAttrib: () => ({ name: 'position', type: 0, size: 1 }),
    getProgramParameter: (_program: unknown, name: string) =>
      name === 'ACTIVE_UNIFORMS' ? maps.length : 1,
    getParameter: (name: string) => {
      if (name === 'VERSION') {
        return 'WebGL 2.0';
      }

      return name === 'SCISSOR_BOX' || name === 'VIEWPORT' ? [0, 0, 1, 1] : 16;
    },
  };

  const context = new Proxy(answers, {
    get(target, key: string) {
      if (key in target) {
        return target[key];
      }

      if (key.startsWith('create')) {
        return create;
      }

      if (key.startsWith('delete')) {
        return remove(key);
      }

      return /^[A-Z]/u.test(key) ? key : () => ({});
    },
  }) as unknown as WebGL2RenderingContext;

  const canvas = Object.assign(new EventTarget(), {
    width: 1,
    height: 1,
    style: {},
    setAttribute: () => undefined,
    getContext: () => context,
  }) as unknown as HTMLCanvasElement;

  return {
    canvas,
    context,
    rejected,
    lose() {
      lost = true;
      canvas.dispatchEvent(new Event('webglcontextlost'));
    },
    restore() {
      lost = false;
      generation++;
      canvas.dispatchEvent(new Event('webglcontextrestored'));
    },
  };
};
