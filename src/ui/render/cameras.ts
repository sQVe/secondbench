import { OrthographicCamera, PerspectiveCamera, Vector3, Raycaster, Vector2, Plane } from 'three';

import type { Camera, Point } from './geometry.ts';

interface Viewport {
  readonly width: number;
  readonly height: number;
}

export interface Orbit {
  readonly tilt: number;
  readonly turn: number;
}

type Lens = OrthographicCamera | PerspectiveCamera;
const field = 32;
const turnDegrees = 360;
const near = 0.01;
const far = 10000;
// A depth step grows with the square of the distance and shrinks with the near plane. A plane this
// close hides a surface only when the camera is about to pass through it.
const nearFraction = 0.003;
const elevation = 100;
const minimumDistance = 13;
const normal = new Vector3(0, 0, 1);

const horizon = 0.15;

export const cameras = (): {
  frame: (view: Camera, size: Viewport, orbit: Orbit) => Lens;
  ray: (point: Point) => Raycaster;
  ground: (point: Point) => Point | null;
  project: (point: Vector3) => Point;
} => {
  const plane = new Plane(normal, 0);
  const top = new OrthographicCamera(0, 1, 1, 0, near, far);
  const angled = new PerspectiveCamera(field, 1, near, far);
  const raycaster = new Raycaster();
  const forward = new Vector3();
  let camera: Lens = top;
  let width = 1;
  let height = 1;

  top.position.z = elevation;

  const ray = (point: Point) => {
    const cursor = new Vector2((point.x * 2) / width - 1, 1 - (point.y * 2) / height);

    raycaster.setFromCamera(cursor, camera);
    // A pick starts where the picture does.
    raycaster.near = camera.near / raycaster.ray.direction.dot(camera.getWorldDirection(forward));

    return raycaster;
  };

  return {
    frame(view, size, orbit) {
      width = size.width;
      height = size.height;
      const span = height / view.scale;
      const aspect = width / height;

      if (!orbit.tilt) {
        camera = top;
        top.left = -view.x / view.scale;
        top.top = view.y / view.scale;
        top.right = top.left + span * aspect;
        top.bottom = top.top - span;
      } else {
        camera = angled;
        angled.aspect = aspect;

        const target = new Vector3(
          (width / 2 - view.x) / view.scale,
          (view.y - height / 2) / view.scale,
          0,
        );

        const distance = Math.max(
          minimumDistance,
          span / (2 * Math.tan((angled.fov * Math.PI) / turnDegrees)),
        );

        angled.near = distance * nearFraction;
        angled.zoom = (distance * 2 * Math.tan((angled.fov * Math.PI) / turnDegrees)) / span;

        angled.position
          .set(0, -Math.sin(orbit.tilt), Math.cos(orbit.tilt))
          .applyAxisAngle(normal, orbit.turn)
          .multiplyScalar(distance)
          .add(target);

        angled.up.set(0, 1, 0).applyAxisAngle(normal, orbit.turn);
        angled.lookAt(target);
      }

      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();

      return camera;
    },
    ray,
    ground(point) {
      const line = ray(point).ray;

      // The board plane has no stable cursor intersection near the horizon.
      if (Math.abs(line.direction.z) < horizon || Math.abs(camera.position.z) < horizon) {
        return null;
      }

      const hit = line.intersectPlane(plane, new Vector3());

      return hit ? { x: hit.x, y: -hit.y } : null;
    },
    project(point) {
      const p = point.clone().project(camera);

      return { x: ((p.x + 1) * width) / 2, y: ((1 - p.y) * height) / 2 };
    },
  };
};
