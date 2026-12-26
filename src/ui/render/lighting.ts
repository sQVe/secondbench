import {
  AmbientLight,
  Mesh,
  MeshBasicMaterial,
  TorusGeometry,
  DirectionalLight,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  Texture,
} from 'three';
import type { IUniform, Scene, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import type { Board } from '../../core/board.ts';
import { radians } from './placement.ts';

export interface Lighting {
  readonly brightness: number;
  readonly reflection: number;
  readonly angle: number;
}

interface LightFrame extends Lighting {
  readonly rotation: number;
  readonly populated: boolean;
  /** Names the set of parts on the board. New parts need their own reflections and shadows. */
  readonly removed: string;
}

export const lightingChanges = (
  previous: LightFrame | undefined,
  next: LightFrame,
): { lamp: boolean; shadow: boolean; exposure: boolean; reflection: boolean } => {
  if (!previous) {
    return { lamp: true, shadow: true, exposure: true, reflection: true };
  }

  const lamp = previous.angle !== next.angle;
  const parts = previous.removed !== next.removed;
  const turned = previous.rotation !== next.rotation;
  const swapped = parts || previous.populated !== next.populated;

  return {
    lamp,
    shadow: lamp || turned || swapped,
    exposure: previous.brightness !== next.brightness,
    reflection: lamp || parts || previous.reflection !== next.reflection,
  };
};

const percent = 100;
const metallicThreshold = 0.5;
const studioStrength = 0.56;
const roomFill = 0.12;
const defaultReflection = 80;
const shadowSize = 2048;
const margin = 0.8;
const ambientStrength = 1.19;
const pitch = -0.1;
const lampStrength = 1.65;
const baseRotation = 0.25;
const slope = 0.83;
const farFactor = 4;

export const reflections = (scene: Scene): ((strength: number) => void) => {
  const originals = new WeakMap<MeshStandardMaterial, number>();

  // Parts come and go, so look for the metal that is in the scene now.
  const metals = () => {
    const found = new Map<MeshStandardMaterial, number>();

    scene.traverse((object) => {
      if (!('material' in object)) {
        return;
      }

      const entries = Array.isArray(object.material) ? object.material : [object.material];

      for (const material of entries) {
        if (material instanceof MeshStandardMaterial) {
          const metalness = originals.get(material) ?? material.metalness;

          originals.set(material, metalness);

          if (metalness > metallicThreshold) {
            found.set(material, metalness);
          }
        }
      }
    });

    return found;
  };

  return (strength) => {
    scene.environmentIntensity = roomFill * strength;

    for (const [material, metalness] of metals()) {
      material.metalness = metalness * Math.min(1, strength);

      // The combined mask and copper map uses the softer scene light across both finishes.
      if (!material.metalnessMap) {
        material.envMap = scene.environment;
      }

      if (material.envMap) {
        material.envMapIntensity = studioStrength * strength;
        material.envMapRotation.copy(scene.environmentRotation);
      }
    }
  };
};

const studio = (renderer: WebGLRenderer) => {
  const room = new RoomEnvironment();

  const halo = { radius: 1.6, tube: 0.12, radial: 12, segments: 64, intensity: 5 };

  const ring = new Mesh(
    new TorusGeometry(halo.radius, halo.tube, halo.radial, halo.segments),
    new MeshBasicMaterial({ color: '#fff8eb' }),
  );

  ring.material.color.multiplyScalar(halo.intensity);
  ring.position.z = 2;
  room.add(ring);
  let table: IUniform<unknown> | undefined;

  room.traverse((object) => {
    if (object instanceof Mesh && object.material instanceof MeshStandardMaterial) {
      object.material.onBeforeCompile = ({ uniforms }) => {
        table = uniforms.dfgLUT;
      };
    }
  });

  const generator = new PMREMGenerator(renderer);
  const environment = generator.fromScene(room, 0, undefined, undefined, { size: 64 });

  generator.dispose();
  room.dispose();

  return { environment, reflectance: table?.value };
};

export const microscope = (
  renderer: WebGLRenderer,
  scene: Scene,
  board: Board,
): {
  adjust: (frame: LightFrame) => void;
  dispose: () => void;
} => {
  let { environment, reflectance } = studio(renderer);

  scene.environment = environment.texture;
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = PCFShadowMap;
  const fill = new AmbientLight('#ffffff', ambientStrength);
  const lamp = new DirectionalLight('#fffaf0', lampStrength);
  const extent = Math.max(board.width, board.height);
  const radius = extent * margin;

  lamp.castShadow = true;
  lamp.target.position.set(board.width / 2, -board.height / 2, 0);
  lamp.shadow.mapSize.set(shadowSize, shadowSize);
  lamp.shadow.normalBias = 0.015;
  lamp.shadow.bias = -0.00015;

  Object.assign(lamp.shadow.camera, {
    left: -radius,
    right: radius,
    bottom: -radius,
    top: radius,
    far: extent * farFactor,
  });

  lamp.shadow.camera.updateProjectionMatrix();
  scene.add(lamp, lamp.target, fill);
  const reflect = reflections(scene);
  let previous: LightFrame | undefined;

  const release = () => {
    environment.dispose();
    lamp.shadow.dispose();

    // Every renderer shares this table. On restore three.js forgets that the old context used it,
    // so its listener would keep the renderer alive after the board closes.
    if (reflectance instanceof Texture) {
      reflectance.dispose();
    }
  };

  const restore = () => {
    // The environment was rendered into a GPU target and has no source image to upload again.
    ({ environment, reflectance } = studio(renderer));
    scene.environment = environment.texture;
    previous = undefined;
  };

  renderer.domElement.addEventListener('webglcontextlost', release);
  renderer.domElement.addEventListener('webglcontextrestored', restore);

  return {
    adjust(settings) {
      const changes = lightingChanges(previous, settings);

      previous = settings;
      renderer.shadowMap.needsUpdate ||= changes.shadow;

      if (changes.exposure) {
        renderer.toneMappingExposure = settings.brightness / percent;
      }

      if (changes.lamp) {
        const angle = radians(settings.angle);

        scene.environmentRotation.set(pitch, baseRotation, angle);
        lamp.position.copy(lamp.target.position);
        lamp.position.x += Math.sin(angle) * extent * slope;
        lamp.position.y += Math.cos(angle) * extent * slope;
        lamp.position.z = extent;
      }

      if (changes.reflection) {
        reflect(settings.reflection / defaultReflection);
      }
    },
    dispose() {
      renderer.domElement.removeEventListener('webglcontextlost', release);
      renderer.domElement.removeEventListener('webglcontextrestored', restore);
      release();
    },
  };
};
