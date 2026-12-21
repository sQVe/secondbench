import { Matrix4 } from 'three';

import type { Part } from '../../core/board.ts';
import { radians } from './geometry.ts';

// Rear angles already include a half turn. STEP vertices mirror local X before
// placement. The camera flip and the rear surface depth belong to the scene.
export const placement = (part: Part): Matrix4 =>
  new Matrix4().makeRotationZ(radians(part.angle)).setPosition(part.x, -part.y, 0);
