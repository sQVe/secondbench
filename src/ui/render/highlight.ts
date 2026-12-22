import {
  BufferGeometry,
  Color,
  DoubleSide,
  EqualDepth,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Path,
  ShapeUtils,
  ShapePath,
  Vector2,
} from 'three';
import type { Texture } from 'three';

import type { Board, Pad } from '../../core/board.ts';
import { diagramInk } from './finish.ts';
import { displayColors } from './presentation.ts';

const shapes = (pad: Pad) => {
  const minimum = 3;

  const rings = pad.outline
    .filter((ring) => ring.length >= minimum)
    .map((ring) => ring.map(({ x, y }) => new Vector2(x, -y)));

  if (rings.length === 1 && rings[0]) {
    return [{ shape: rings[0], holes: [] }];
  }

  const paths = new ShapePath();

  paths.userData.style = { fillRule: 'evenodd' };
  paths.subPaths = rings.map((points) => new Path(points));

  return paths.toShapes().map((shape) => shape.extractPoints(1));
};

const lands = (board: Board, back: boolean) => {
  const ids = new Map<string, number>();
  const vertices: number[] = [];
  const uv: number[] = [];
  const codes: number[] = [];
  const indices: number[] = [];
  const z = back ? -board.thickness : 0;

  const append = (shape: Vector2[], holes: Vector2[][], code: number) => {
    const start = codes.length;
    const faces = ShapeUtils.triangulateShape(shape, holes);

    for (const face of faces) {
      for (const index of face) {
        indices.push(start + index);
      }
    }

    for (const { x, y } of holes.length === 0 ? shape : [shape, ...holes].flat()) {
      vertices.push(x, y, z);
      uv.push(x / board.width, 1 + y / board.height);
      codes.push(code);
    }
  };

  // Keep the canvas paint order. A later pad, even an unconnected one, can cover an earlier pad.
  for (const pad of board.parts.flatMap((part) => part.pads)) {
    if (pad.net && !ids.has(pad.net)) {
      ids.set(pad.net, ids.size + 1);
    }

    const code = ids.get(pad.net) ?? 0;

    for (const { shape, holes } of shapes(pad)) {
      append(shape, holes, code);
    }
  }

  const geometry = new BufferGeometry();
  const dimensions = 3;

  geometry.setAttribute('position', new Float32BufferAttribute(vertices, dimensions));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setAttribute('netCode', new Float32BufferAttribute(codes, 1));
  geometry.setIndex(indices);

  return { geometry, ids };
};

export const highlights = (
  board: Board,
  back: boolean,
  map: Texture,
): {
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  show: (net: string) => void;
  dispose: () => void;
} => {
  const { geometry, ids } = lands(board, back);
  const selected = { value: 0 };

  // Equal depth cuts the overlay at the actual slab, including drills, slots and routed openings.
  const material = new MeshBasicMaterial({
    map,
    side: DoubleSide,
    depthFunc: EqualDepth,
    depthWrite: false,
    toneMapped: false,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms['selectedNet'] = selected;
    shader.uniforms['padInk'] = { value: new Color(diagramInk.pad) };
    shader.uniforms['netInk'] = { value: new Color(diagramInk.selected) };

    shader.vertexShader =
      'attribute float netCode; uniform float selectedNet; varying float matchNet;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nmatchNet = float(netCode == selectedNet);',
      );

    // Only the amber pads have more red than blue. Leave reference ink and outlines intact.
    shader.fragmentShader =
      'uniform vec3 padInk, netInk; varying float matchNet;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float ink = clamp((diffuseColor.r - diffuseColor.b) / (padInk.r - padInk.b), 0.0, 1.0);
        diffuseColor.rgb += matchNet * ink * (netInk - padInk);`,
      );
  };

  displayColors(material);
  const mesh = new Mesh(geometry, material);

  mesh.visible = false;
  mesh.renderOrder = 1;
  mesh.raycast = () => undefined;

  return {
    mesh,
    show(net) {
      selected.value = ids.get(net) ?? 0;
      mesh.visible = selected.value !== 0;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
};
