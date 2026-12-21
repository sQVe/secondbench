import {
  CanvasTexture,
  CircleGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';

import { finish } from './finish.ts';
import { board, drills, tipPixels } from './geometry.ts';
import type { Camera, Point } from './geometry.ts';

const circleSegments = 32;

export const surface = (): {
  canvas: HTMLCanvasElement;
  resize: (width: number, height: number) => void;
  draw: (view: Camera, probe: Point | null) => void;
  dispose: () => void;
} => {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  const scene = new Scene();
  const camera = new OrthographicCamera(0, 1, 1, 0);

  camera.position.z = 3;
  const texture = new CanvasTexture(finish());

  texture.colorSpace = SRGBColorSpace;

  const face = new Mesh(
    new PlaneGeometry(board.width, board.height),
    new MeshBasicMaterial({ map: texture }),
  );

  face.position.set(board.width / 2, -board.height / 2, 0);

  const openings = drills();

  const holes = new InstancedMesh(
    new CircleGeometry(1, circleSegments),
    new MeshBasicMaterial({ color: '#101416' }),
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
    new MeshBasicMaterial({ color: '#ff5146' }),
  );

  scene.add(face, holes, tip);

  return {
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
