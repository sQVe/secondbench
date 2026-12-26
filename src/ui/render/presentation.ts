import {
  DepthTexture,
  Group,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NearestFilter,
  ShaderMaterial,
  WebGLRenderTarget,
} from 'three';
import type { Camera, IUniform, Material, Scene, WebGLRenderer } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';

// Sample opposing slopes so a flat board stays evenly lit even at a steep angle.
// Distances in view space keep unrelated layers from shading each other through a hole.
const contactShading = `
  varying vec2 vUv;
  uniform sampler2D tDiffuse;
  uniform highp sampler2D depthMap;
  uniform mat4 inverseProjection;
  uniform bool shaded;

  vec4 unproject(vec2 uv) {
    float depth = texture2D(depthMap, uv).x;
    return inverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  }

  float slope(vec3 centre, vec2 offset) {
    vec4 point = unproject(vUv + offset);
    vec3 delta = point.xyz / point.w - centre;
    float distanceToSample = length(delta);
    return delta.z / max(distanceToSample, 0.001) * (1.0 - smoothstep(0.8, 2.0, distanceToSample));
  }

  void main() {
    gl_FragColor = texture2D(tDiffuse, vUv);
    if (!shaded || gl_FragColor.a < 1.0) return;
    vec4 point = unproject(vUv);
    vec3 centre = point.xyz / point.w;
    vec2 pixel = 1.0 / vec2(textureSize(depthMap, 0));
    float spacing = 2.0 * pixel.x * inverseProjection[0][0] / point.w;
    float radius = clamp(0.35 / max(spacing, 0.001), 2.0, 16.0);
    float occlusion = 0.0;
    for (int i = 0; i < 6; i++) {
      float angle = float(i) * 2.4;
      vec2 offset = round(vec2(cos(angle), sin(angle)) * (1.0 + radius * float(i) / 5.0)) * pixel;
      occlusion += clamp(slope(centre, offset) + slope(centre, -offset) - 0.06, 0.0, 1.0);
    }
    // The resolved frame already holds display colours. Attenuate in linear light.
    if (occlusion > 0.0) {
      vec4 linear = sRGBTransferEOTF(gl_FragColor);
      linear.rgb *= 1.0 - occlusion * 0.085;
      gl_FragColor = sRGBTransferOETF(linear);
    }
  }
`;

const prepared = new WeakSet<Material>();

// Keep a little reflected room light at minimum glare so bare metal remains visible.
const glareResponse = `
  #include <lights_fragment_end>
  reflectedLight.directSpecular *= glare;
  reflectedLight.indirectSpecular *= mix(0.28, 1.0, glare);
  #ifdef USE_CLEARCOAT
    clearcoatSpecularDirect *= glare;
    clearcoatSpecularIndirect *= glare;
  #endif
`;

// Offscreen targets normally receive linear colors. Resolve the same display colors as the canvas,
// including the unlit probe and Boardview, before averaging the edge samples.
export const displayColors = (
  ...[material, glare]:
    | [MeshBasicMaterial]
    | [MeshStandardMaterial | MeshBasicMaterial, IUniform<number>]
): void => {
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

    if (glare && material instanceof MeshStandardMaterial) {
      shader.uniforms['glare'] = glare;

      shader.fragmentShader =
        'uniform float glare;\n' +
        shader.fragmentShader.replace('#include <lights_fragment_end>', glareResponse);
    }

    if (material.toneMapped) {
      shader.toneMapping = renderer.toneMapping;
    }
  };
};

export const presentation = (
  renderer: WebGLRenderer,
  scene: Scene,
  glare: IUniform<number>,
): {
  /** Give materials that joined the scene the colors of the display. */
  prepare: () => void;
  draw: (camera: Camera, populated: boolean) => void;
  dispose: () => void;
} => {
  const prepare = () => {
    scene.traverse((object) => {
      if ('material' in object) {
        const entries = Array.isArray(object.material) ? object.material : [object.material];

        for (const material of entries) {
          if (material instanceof MeshBasicMaterial || material instanceof MeshStandardMaterial) {
            displayColors(material, glare);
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
    depthTexture: new DepthTexture(1, 1),
    storeMultisampledColorBuffer: false,
    storeMultisampledDepthBuffer: false,
  });

  const inverse = new Matrix4();
  const shaded = { value: false };

  const copy = new FullScreenQuad(
    new ShaderMaterial({
      vertexShader: CopyShader.vertexShader,
      fragmentShader: contactShading,
      uniforms: {
        tDiffuse: { value: frame.texture },
        depthMap: { value: frame.depthTexture },
        inverseProjection: { value: inverse },
        shaded,
      },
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
    draw(camera, populated) {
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
      inverse.copy(camera.projectionMatrixInverse);
      shaded.value = populated;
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
