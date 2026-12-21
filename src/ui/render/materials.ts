import { BufferAttribute, MeshStandardMaterial, Vector3 } from 'three';
import type { BufferGeometry, Texture } from 'three';

import type { Board, Part } from '../../core/board.ts';
import { local, radians } from './geometry.ts';
import { packageBody } from './packages.ts';

type Asset = Board['meshes'][string];

const finishes = {
  metal: { metalness: 0.78, roughness: 0.32 },
  epoxy: { metalness: 0.02, roughness: 0.69 },
  ceramic: { metalness: 0.03, roughness: 0.4 },
  resin: { metalness: 0.02, roughness: 0.22 },
};

const palette = (kind: string | undefined) => {
  if (kind === 'sensor') {
    return finishes.metal;
  }

  if (kind === 'capacitor') {
    return finishes.ceramic;
  }

  if (kind === 'led') {
    return finishes.resin;
  }

  return finishes.epoxy;
};

const applySource = (asset: Asset, values: BufferAttribute) => {
  if (asset.primitives !== undefined && asset.materials) {
    const ranges = new Uint32Array(
      Uint8Array.from(atob(asset.primitives), (c) => c.charCodeAt(0)).buffer,
    );

    const stride = 5;
    const materialIndex = 4;

    for (let i = 0; i < ranges.length; i += stride) {
      const first = ranges[i] ?? 0;
      const end = first + (ranges[i + 1] ?? 0);
      const source = asset.materials[ranges[i + materialIndex] ?? -1];

      if (!source || end > values.count) {
        continue;
      }

      for (let j = first; j < end; j++) {
        values.setXY(
          j,
          source.roughnessFactor ?? values.getX(j),
          source.metallicFactor ?? values.getY(j),
        );
      }
    }
  }
};

const ferrite = { r: 0.07, g: 0.065, b: 0.06 };

// Keep material boundaries in one instanced draw. No inferred finish changes a terminal ID.
const properties = (
  geometry: BufferGeometry,
  asset: Asset,
  part: Part,
  kind: string | undefined,
) => {
  const count = geometry.getAttribute('position').count;
  const values = new BufferAttribute(new Float32Array(count * 2), 2);
  const base = palette(kind);
  const color = geometry.getAttribute('color');
  const raw = Uint8Array.from(atob(asset.colors), (c) => c.charCodeAt(0));
  const lead = Number.parseInt(asset.terminalFinish, 16);
  const green = 256;
  const red = 65536;
  const channels = 3;
  const feet = new Set(part.estimatedTerminals?.flatMap((t) => t.vertices));

  for (let i = 0; i < count; i++) {
    const start = i * channels;
    const rgb = (raw[start] ?? 0) * red + (raw[start + 1] ?? 0) * green + (raw[start + 2] ?? 0);
    const metal = feet.has(i) || rgb === lead;
    const finish = metal ? finishes.metal : base;

    values.setXY(i, finish.roughness, finish.metalness);

    if (kind === 'inductor' && !metal) {
      color.setXYZ(i, ferrite.r, ferrite.g, ferrite.b);
    }
  }

  applySource(asset, values);
  geometry.setAttribute('surfaceFinish', values);
};

export const verticalLed = (part: Part): boolean => {
  const [first, second] = part.pads;

  if (packageBody(part)?.kind !== 'led' || !first || !second) {
    return false;
  }

  const delta = local(second, first, radians(part.angle));

  return Math.abs(delta.y) > Math.abs(delta.x);
};

const lens = `
  vec2 xy = vPackage.xy;
  vec2 p = abs(xy);
  float resin = smoothstep(0.39, 0.52, vPackage.z);
  float ends = smoothstep(0.30, 0.36, p.x) * (1.0 - resin);
  vec3 base = mix(vec3(0.71,0.66,0.53), vec3(0.58,0.56,0.50), ends);
  float rim = smoothstep(0.35,0.49,max(p.x*1.35,p.y));
  float die = 1.0-smoothstep(0.08,0.13,max(p.x*1.6,p.y));
  float well = smoothstep(0.24,0.30,length(xy*vec2(1.65,1.0)));
  vec3 glass = mix(vec3(0.58,0.46,0.25),vec3(0.78,0.75,0.65),well);
  glass = mix(glass,vec3(0.97,0.93,0.83),rim);
  float wire = 1.0-smoothstep(0.003,0.012,abs(xy.y-0.09*sin(12.0*xy.x)));
  wire *= smoothstep(0.0,0.02,xy.x)*(1.0-smoothstep(0.16,0.19,xy.x));
  glass = mix(glass,vec3(0.89,0.68,0.28),wire);
  glass = mix(glass,vec3(0.23,0.10,0.05),die*0.82);
  diffuseColor.rgb = mix(base,glass,resin);
  roughnessFactor = mix(0.46,0.22,resin);
  metalnessFactor = ends*0.78;
`;

export const componentMaterial = (
  geometry: BufferGeometry,
  part: Part,
  map: Texture | null,
  asset?: Asset,
): MeshStandardMaterial => {
  const kind = packageBody(part)?.kind;

  const material = new MeshStandardMaterial({
    map,
    vertexColors: asset !== undefined,
    ...palette(kind),
  });

  if (asset) {
    properties(geometry, asset, part, kind);
  }

  const led = kind === 'led';

  if (!asset && !led) {
    return material;
  }

  // The shader supplies each finish. Use the standard uniform as its reflection scale.
  material.metalness = 1;
  const vertical = verticalLed(part);

  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;

  if (!bounds) {
    throw new Error('Missing package bounds');
  }

  const size = bounds.getSize(new Vector3());
  const center = bounds.getCenter(new Vector3());

  center.z = bounds.min.z;

  material.customProgramCacheKey = () =>
    JSON.stringify([!!asset, led, vertical, material.userData.ink]);

  material.onBeforeCompile = (shader) => {
    const attr = asset ? 'attribute vec2 surfaceFinish; varying vec2 vFinish;' : '';
    const varying = led ? 'varying vec3 vPackage;' : '';

    shader.uniforms['packageSize'] = { value: size };
    shader.uniforms['packageCenter'] = { value: center };
    const assign = asset ? 'vFinish = surfaceFinish;' : '';
    const axis = vertical ? 'yxz' : 'xyz';

    const coords = led
      ? `vPackage=((position-packageCenter)/max(packageSize,vec3(0.001))).${axis};`
      : '';

    shader.vertexShader =
      attr +
      varying +
      'uniform vec3 packageSize,packageCenter;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n' + assign + coords,
      );

    const fragment = asset ? 'varying vec2 vFinish;' : '';
    const factors = asset ? 'roughnessFactor=vFinish.x; metalnessFactor=vFinish.y;' : '';

    const resin = led ? lens : '';

    shader.fragmentShader =
      fragment +
      varying +
      '\n' +
      shader.fragmentShader.replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\n' + factors + resin + 'metalnessFactor *= metalness;',
      );

    if (material.userData.ink === true) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '').replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec4 ink=texture2D(map,vMapUv);
        diffuseColor.rgb=mix(diffuseColor.rgb,ink.rgb,ink.a);`,
      );
    }
  };

  return material;
};
