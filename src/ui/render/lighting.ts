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
} from 'three';
import type { Scene, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import type { Board } from '../../core/board.ts';
import { radians } from './geometry.ts';

export interface Lighting {
  readonly brightness: number;
  readonly reflection: number;
  readonly angle: number;
}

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

export const microscope = (
  renderer: WebGLRenderer,
  scene: Scene,
  board: Board,
): {
  adjust: (lighting: Lighting) => void;
  dispose: () => void;
} => {
  const room = new RoomEnvironment();

  const halo = { radius: 1.6, tube: 0.12, radial: 12, segments: 64, intensity: 5 };

  const ring = new Mesh(
    new TorusGeometry(halo.radius, halo.tube, halo.radial, halo.segments),
    new MeshBasicMaterial({ color: '#fff8eb' }),
  );

  ring.material.color.multiplyScalar(halo.intensity);
  ring.position.z = 2;
  room.add(ring);
  const generator = new PMREMGenerator(renderer);
  const environment = generator.fromScene(room, 0, undefined, undefined, { size: 64 });

  generator.dispose();
  room.dispose();
  scene.environment = environment.texture;
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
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
  const materials = new Map<MeshStandardMaterial, number>();

  scene.traverse((object) => {
    if ('material' in object && object.material instanceof MeshStandardMaterial) {
      if (
        object.material.metalness > metallicThreshold ||
        object.material.userData.mixed === true
      ) {
        materials.set(object.material, object.material.metalness);
        object.material.envMap = environment.texture;
      }
    }
  });

  return {
    adjust(settings) {
      const angle = radians(settings.angle);
      const reflection = settings.reflection / defaultReflection;

      renderer.toneMappingExposure = settings.brightness / percent;
      scene.environmentIntensity = roomFill * reflection;
      scene.environmentRotation.set(pitch, baseRotation, angle);
      lamp.position.copy(lamp.target.position);
      lamp.position.x += Math.sin(angle) * extent * slope;
      lamp.position.y += Math.cos(angle) * extent * slope;
      lamp.position.z = extent;

      for (const [material, metalness] of materials) {
        material.envMapIntensity = studioStrength * reflection;
        material.envMapRotation.copy(scene.environmentRotation);
        material.metalness = metalness * Math.min(1, reflection);
      }
    },
    dispose() {
      environment.dispose();
      lamp.shadow.dispose();
    },
  };
};
