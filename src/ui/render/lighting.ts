import {
  AmbientLight,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  DirectionalLight,
  SpotLight,
  MeshStandardMaterial,
  ACESFilmicToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  Texture,
} from 'three';
import type { IUniform, Scene, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import type { Board } from '../../core/board.ts';
import { radians } from './placement.ts';

export interface Lighting {
  readonly diffused: boolean;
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

  const lamp = previous.angle !== next.angle || previous.diffused !== next.diffused;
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
const studioStrength = 0.37;
const roomFill = 0.18;
const defaultReflection = 80;
const shadowSize = 2048;
const margin = 0.8;

const pitch = -0.1;
const diffused = { lamp: 1.55, fill: 0.42, contact: 0.88, blur: 7, panel: 1.2, intensity: 3.2 };
const direct = { lamp: 2.85, fill: 0.12, contact: 0.36, blur: 1.5, panel: 0.38, intensity: 12 };
const heightFactor = 1.65;
const coneDegrees = 30;
const baseRotation = 0.25;
const slope = 0.96;
const farFactor = 4;

export const reflections = (scene: Scene): void => {
  // Rework can introduce new materials. Plated board faces share the softer mask lighting.
  scene.traverse((object) => {
    if (!(object instanceof Mesh)) {
      return;
    }

    const entries = Array.isArray(object.material) ? object.material : [object.material];

    for (const material of entries) {
      if (!(material instanceof MeshStandardMaterial)) {
        continue;
      }

      if (material.metalness > metallicThreshold && !material.metalnessMap) {
        material.envMap = scene.environment;
        material.envMapIntensity = studioStrength;
        material.envMapRotation.copy(scene.environmentRotation);
      }
    }
  });
};

const studio = (renderer: WebGLRenderer, source: typeof diffused) => {
  const room = new RoomEnvironment();

  const panels = [
    { x: -1.6, y: 1, width: 2.4, height: 1.6, color: '#fff3de' },
    { x: 1.7, y: -0.5, width: 0.6, height: 3, color: '#e1efff' },
  ];

  for (const { x, y, width, height, color } of panels) {
    const softbox = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color }));

    softbox.material.color.multiplyScalar(source.intensity);
    softbox.scale.setScalar(source.panel);
    softbox.position.set(x, y, 2);
    softbox.lookAt(0, 0, 0);
    room.add(softbox);
  }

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

const cast = (lamp: DirectionalLight | SpotLight, board: Board, size: number, blur: number) => {
  const extent = Math.max(board.width, board.height);
  const radius = extent * margin;

  lamp.shadow.radius = blur;
  lamp.castShadow = true;
  lamp.target.position.set(board.width / 2, -board.height / 2, 0);
  lamp.shadow.mapSize.set(size, size);
  lamp.shadow.normalBias = 0.015;
  lamp.shadow.bias = -0.00015;

  lamp.shadow.camera.far = extent * farFactor;

  if (lamp instanceof SpotLight) {
    lamp.shadow.camera.near = extent / farFactor;
  } else {
    Object.assign(lamp.shadow.camera, {
      left: -radius,
      right: radius,
      bottom: -radius,
      top: radius,
    });
  }

  lamp.shadow.camera.updateProjectionMatrix();
};

export const microscope = (
  renderer: WebGLRenderer,
  scene: Scene,
  board: Board,
): {
  glare: IUniform<number>;
  adjust: (frame: LightFrame) => void;
  dispose: () => void;
} => {
  let soft = studio(renderer, diffused);
  let hard = studio(renderer, direct);
  const glare = { value: 1 };

  scene.environment = soft.environment.texture;
  scene.environmentIntensity = roomFill;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = PCFShadowMap;
  const fill = new AmbientLight('#ffffff', diffused.fill);
  const extent = Math.max(board.width, board.height);
  // Scale the lamp distance with the board and compensate for inverse-square falloff.
  const height = extent * heightFactor;
  const distanceSquared = height * height * (1 + slope * slope);
  const lamp = new SpotLight('#fffaf0', diffused.lamp * distanceSquared);
  const overhead = { slope: 0.48, blur: 6 };
  const offset = 40;
  const contact = new DirectionalLight('#fffaff', diffused.contact);

  lamp.angle = radians(coneDegrees);
  lamp.penumbra = 0.7;
  cast(lamp, board, shadowSize, diffused.blur);
  cast(contact, board, shadowSize / 2, overhead.blur);
  contact.position.copy(contact.target.position);
  contact.position.x += extent * overhead.slope;
  contact.position.z = extent;
  scene.add(contact, contact.target);
  scene.add(lamp, lamp.target, fill);
  let previous: LightFrame | undefined;

  const release = () => {
    soft.environment.dispose();
    hard.environment.dispose();
    lamp.shadow.dispose();
    contact.shadow.dispose();

    // Every renderer shares this table. On restore three.js forgets that the old context used it,
    // so its listener would keep the renderer alive after the board closes.
    if (soft.reflectance instanceof Texture) {
      soft.reflectance.dispose();
    }
  };

  const restore = () => {
    // The environment was rendered into a GPU target and has no source image to upload again.
    soft = studio(renderer, diffused);
    hard = studio(renderer, direct);
    scene.environment = soft.environment.texture;
    previous = undefined;
  };

  renderer.domElement.addEventListener('webglcontextlost', release);
  renderer.domElement.addEventListener('webglcontextrestored', restore);

  return {
    glare,
    adjust(settings) {
      const changes = lightingChanges(previous, settings);

      previous = settings;
      renderer.shadowMap.needsUpdate ||= changes.shadow;

      if (changes.exposure) {
        renderer.toneMappingExposure = settings.brightness / percent;
      }

      if (changes.lamp) {
        const source = settings.diffused ? diffused : direct;
        const angle = radians(settings.angle - offset);

        scene.environment = (settings.diffused ? soft : hard).environment.texture;
        lamp.intensity = source.lamp * distanceSquared;
        lamp.shadow.radius = source.blur;
        fill.intensity = source.fill;
        contact.intensity = source.contact;

        scene.environmentRotation.set(pitch, baseRotation, angle);
        lamp.position.copy(lamp.target.position);
        lamp.position.x += Math.sin(angle) * height * slope;
        lamp.position.y += Math.cos(angle) * height * slope;
        lamp.position.z = height;
      }

      if (changes.reflection) {
        glare.value = settings.reflection / defaultReflection;
        reflections(scene);
      }
    },
    dispose() {
      renderer.domElement.removeEventListener('webglcontextlost', release);
      renderer.domElement.removeEventListener('webglcontextrestored', restore);
      release();
    },
  };
};
