import {
  BufferGeometry,
  Color,
  DoubleSide,
  EqualDepth,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
} from 'three';
import type { Texture } from 'three';

import { boardviewPads } from '../../../core/board.ts';
import type { Board } from '../../../core/board.ts';
import { landFaces } from '../lands.ts';
import { displayColors } from '../presentation.ts';
import { diagramInk } from './finish.ts';
import { diagramFaces } from './glow.ts';

const conductors = (board: Board, back: boolean, opposite: Board['nets']) => {
  const ids = new Map<string, number>();
  const vertices: number[] = [];
  const uv: number[] = [];
  const codes: number[] = [];
  const indices: number[] = [];
  const z = back ? -board.thickness : 0;

  const append = ({ points, faces }: ReturnType<typeof landFaces>[number], code: number) => {
    const start = codes.length;

    for (const face of faces) {
      for (const index of face) {
        indices.push(start + index);
      }
    }

    for (const { x, y } of points) {
      vertices.push(x, y, z);
      uv.push(x / board.width, 1 + y / board.height);
      codes.push(code);
    }
  };

  const codeOf = (net: string) => {
    if (net && !ids.has(net)) {
      ids.set(net, ids.size + 1);
    }

    return ids.get(net) ?? 0;
  };

  // A bridge or copper drawing can have no net. Paint it first so named connections win.
  for (const area of diagramFaces(board.copper)) {
    append(area, 0);
  }

  for (const { net, copper } of board.nets) {
    const code = codeOf(net);

    for (const area of diagramFaces(copper)) {
      append(area, code);
    }
  }

  // Keep the canvas paint order. A later pad, even an unconnected one, can cover an earlier pad.
  for (const pad of board.parts.flatMap(boardviewPads)) {
    const code = codeOf(pad.net);

    for (const area of landFaces(pad)) {
      append(area, code);
    }
  }

  // A net on the other face still dims this face, but has no triangles here.
  for (const { net } of opposite) {
    codeOf(net);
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
  opposite: Board['nets'] = [],
): {
  mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  show: (net: string) => void;
  dispose: () => void;
} => {
  const { geometry, ids } = conductors(board, back, opposite);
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

    // Only the amber pads have excess red. The mask keeps text and outlines out of the highlight.
    shader.fragmentShader =
      'uniform vec3 padInk, netInk; varying float matchNet;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 base = diffuseColor.rgb;
        float pad = clamp((base.r - base.b) / (padInk.r - padInk.b), 0.0, 1.0);
        float metal = diffuseColor.a;
        vec3 lit = mix(base, netInk * mix(0.55, 1.0, pad), metal);
        vec3 dim = base * (1.0 - 0.60 * metal);
        diffuseColor.rgb = mix(dim, lit, matchNet);`,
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
