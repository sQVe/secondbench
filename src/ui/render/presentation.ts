import {
  Group,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  ShaderMaterial,
  WebGLRenderTarget,
} from 'three';
import type { Camera, Material, Scene, WebGLRenderer } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';

const prepared = new WeakSet<Material>();

// Offscreen targets normally receive linear colors. Resolve the same display colors as the canvas,
// including the unlit probe and Boardview, before averaging the edge samples.
export const displayColors = (material: Material): void => {
  if (prepared.has(material)) {
    return;
  }

  prepared.add(material);
  const compile = material.onBeforeCompile.bind(material);
  const key = (material.toneMapped ? 'lit/' : 'unlit/') + material.customProgramCacheKey();

  material.customProgramCacheKey = () => key;

  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer);
    shader.outputColorSpace = renderer.outputColorSpace;

    if (material.toneMapped) {
      shader.toneMapping = renderer.toneMapping;
    }
  };
};

export const presentation = (
  renderer: WebGLRenderer,
  scene: Scene,
): {
  /** Give materials that joined the scene the colors of the display. */
  prepare: () => void;
  draw: (camera: Camera) => void;
  dispose: () => void;
} => {
  const prepare = () => {
    scene.traverse((object) => {
      if ('material' in object) {
        const entries = Array.isArray(object.material) ? object.material : [object.material];

        for (const material of entries) {
          if (material instanceof MeshBasicMaterial || material instanceof MeshStandardMaterial) {
            displayColors(material);
          }
        }
      }
    });
  };

  prepare();

  // A multisampled canvas can present a partial frame during texture uploads on ANGLE.
  // Resolve the complete scene explicitly, then copy it to a single-sample canvas.
  const samples = 4;

  const frame = new WebGLRenderTarget(1, 1, {
    samples: Math.min(samples, renderer.capabilities.maxSamples),
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    resolveDepthBuffer: false,
    storeMultisampledColorBuffer: false,
    storeMultisampledDepthBuffer: false,
  });

  const copy = new FullScreenQuad(
    new ShaderMaterial({
      ...CopyShader,
      uniforms: { tDiffuse: { value: frame.texture }, opacity: { value: 1 } },
      depthTest: false,
      depthWrite: false,
    }),
  );

  const gl = renderer.getContext();
  let linksStarted = false;

  renderer.info.autoReset = false;

  // compile() also links the materials of hidden objects. Let it walk only objects whose visible flag
  // and those of their parents are set. Objects outside the camera's view still count.
  const shown = new Group();

  shown.traverse = (visit) => {
    scene.traverseVisible(visit);
  };

  // The first use of a program waits for its link. Start every link before that, so the browser can
  // run them in parallel.
  const startLinks = (camera: Camera) => {
    if (!linksStarted) {
      linksStarted = true;
      renderer.compile(shown, camera, scene);
    }
  };

  return {
    prepare,
    draw(camera) {
      const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;

      if (!width || !height || gl.isContextLost()) {
        return;
      }

      frame.setSize(width, height);
      renderer.info.reset();
      renderer.setRenderTarget(frame);
      startLinks(camera);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      copy.render(renderer);
    },
    dispose() {
      linksStarted = false;
      copy.material.dispose();
      copy.dispose();
      frame.dispose();
    },
  };
};
