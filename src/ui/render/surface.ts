import {
  CanvasTexture,
  CircleGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

import type { Board } from '../../core/board.ts';
import { finish } from './finish.ts';
import { drills, tipPixels } from './geometry.ts';
import type { Camera, Point } from './geometry.ts';
import { solderMeshes } from './solder.ts';

const circleSegments = 32;

export const surface = (
  board: Board,
): {
  board: Board;
  canvas: HTMLCanvasElement;
  resize: (width: number, height: number) => void;
  draw: (view: Camera, probe: Point | null) => void;
  dispose: () => void;
} => {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  const scene = new Scene();
  const room = new RoomEnvironment();
  const generator = new PMREMGenerator(renderer);
  const environment = generator.fromScene(room, 0, undefined, undefined, { size: 64 });

  generator.dispose();
  room.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.82;
  renderer.toneMapping = NeutralToneMapping;
  scene.environmentRotation.y = 0.25;
  scene.environmentRotation.x = -0.1;
  const solder = solderMeshes(board);

  scene.add(...solder);
  const camera = new OrthographicCamera(0, 1, 1, 0);

  camera.position.z = 3;
  const texture = new CanvasTexture(finish(board, renderer.capabilities.maxTextureSize));

  texture.colorSpace = SRGBColorSpace;

  const face = new Mesh(
    new PlaneGeometry(board.width, board.height),
    new MeshBasicMaterial({ toneMapped: false, map: texture, transparent: true }),
  );

  face.position.set(board.width / 2, -board.height / 2, 0);

  const openings = drills(board);

  const holes = new InstancedMesh(
    new CircleGeometry(1, circleSegments),
    new MeshBasicMaterial({ toneMapped: false, color: '#101416' }),
    openings.length,
  );

  for (const [index, opening] of openings.entries()) {
    const matrix = new Matrix4()
      .makeScale(opening.radius, opening.radius, 1)
      .setPosition(opening.x, -opening.y, 1);

    holes.setMatrixAt(index, matrix);
  }

  const tip = new Mesh(
    new CircleGeometry(1, circleSegments),
    new MeshBasicMaterial({ toneMapped: false, color: '#ff5146' }),
  );

  scene.add(face, holes, tip);

  return {
    board,
    canvas: renderer.domElement,
    resize(width: number, height: number) {
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.setSize(width, height, false);
    },
    draw(view: Camera, probe: Point | null) {
      camera.left = -view.x / view.scale;
      camera.top = view.y / view.scale;
      camera.right = camera.left + renderer.domElement.clientWidth / view.scale;
      camera.bottom = camera.top - renderer.domElement.clientHeight / view.scale;
      camera.updateProjectionMatrix();
      tip.visible = probe !== null;

      if (probe) {
        const radius = tipPixels / view.scale;

        tip.scale.set(radius, radius, 1);
        tip.position.set(probe.x, -probe.y, 2);
      }

      renderer.render(scene, camera);
    },
    dispose() {
      for (const mesh of solder) {
        mesh.dispose();
        mesh.geometry.dispose();
      }

      const finishMaterial = solder[0]?.material;

      finishMaterial?.bumpMap?.dispose();
      finishMaterial?.dispose();

      environment.dispose();
      holes.dispose();
      holes.geometry.dispose();
      holes.material.dispose();
      tip.geometry.dispose();
      tip.material.dispose();
      face.geometry.dispose();
      face.material.dispose();
      texture.dispose();
      renderer.dispose();
    },
  };
};
