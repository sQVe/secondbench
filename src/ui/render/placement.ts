import { Matrix4 } from 'three';

import type { Part } from '../../core/board.ts';
import type { Point } from './geometry.ts';

const degrees = 180;

export const radians = (angle: number): number => (angle * Math.PI) / degrees;

export const rotate = (point: Point, angle: number): Point => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return { x: c * point.x - s * point.y, y: s * point.x + c * point.y };
};

export const local = (point: Point, origin: Point, angle: number): Point =>
  rotate({ x: point.x - origin.x, y: point.y - origin.y }, angle);

// Rear angles already include a half turn. STEP vertices mirror local X before
// placement. The camera flip and the rear surface depth belong to the scene.
export const placement = (part: Part): Matrix4 =>
  new Matrix4().makeRotationZ(radians(part.angle)).setPosition(part.x, -part.y, 0);
