import {
  CanvasTexture,
  ExtrudeGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Path,
  ShapePath,
  SRGBColorSpace,
} from 'three';

import type { Board } from '../../core/board.ts';
import { finish } from './finish.ts';
import { drills } from './geometry.ts';

const thickness = 1.6;
const segments = 24;

const laminate = (board: Board) => {
  const paths = new ShapePath();

  paths.userData.style = { fillRule: 'evenodd' };

  for (const [first, ...rest] of board.outline) {
    if (!first) {
      continue;
    }

    paths.moveTo(first.x, -first.y);

    for (const point of rest) {
      paths.lineTo(point.x, -point.y);
    }
  }

  for (const hole of drills(board)) {
    const path = new Path();

    path.absarc(hole.x, -hole.y, hole.radius, 0, Math.PI * 2, false);
    paths.subPaths.push(path);
  }

  const geometry = new ExtrudeGeometry(paths.toShapes(), {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: segments,
  });

  geometry.translate(0, 0, -thickness);
  const positions = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');

  for (let i = 0; i < positions.count; i++) {
    uv.setXY(i, positions.getX(i) / board.width, 1 + positions.getY(i) / board.height);
  }

  return geometry;
};

export const substrate = (
  board: Board,
  limit: number,
): {
  mesh: Mesh<ExtrudeGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>;
  show: (technical: boolean, net: string) => void;
  dispose: () => void;
} => {
  const texture = new CanvasTexture(finish(board, limit, false));

  texture.colorSpace = SRGBColorSpace;
  const mask = new MeshStandardMaterial({ map: texture, roughness: 0.62, metalness: 0.07 });
  const edge = new MeshStandardMaterial({ color: '#715535', roughness: 0.85 });
  const diagram = new MeshBasicMaterial({ toneMapped: false });

  const mesh = new Mesh<ExtrudeGeometry, (MeshStandardMaterial | MeshBasicMaterial)[]>(
    laminate(board),
    [mask, edge],
  );

  mesh.receiveShadow = true;
  let highlighted = '';

  return {
    mesh,
    show(technical, net) {
      const changed = highlighted !== net || !diagram.map;

      if (technical && changed) {
        highlighted = net;
        diagram.map?.dispose();
        diagram.map = new CanvasTexture(finish(board, limit, true, net));
        diagram.map.colorSpace = SRGBColorSpace;
      }

      mesh.material[0] = technical ? diagram : mask;
    },
    dispose() {
      diagram.map?.dispose();
      diagram.dispose();
      texture.dispose();
      edge.dispose();
      mask.dispose();
      mesh.geometry.dispose();
    },
  };
};
