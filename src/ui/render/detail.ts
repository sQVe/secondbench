import { Matrix4, Vector3 } from 'three';
import type { Box3, BufferGeometry, InstancedMesh } from 'three';

export type DetailLevel = 'overview' | 'full';

const detailPixels = 44;
const minimumSpan = 0.7;

const bounds = (mesh: InstancedMesh) => {
  const matrix = new Matrix4();
  const scaled = new Vector3();
  const areas: Box3[] = [];

  if (!mesh.geometry.boundingBox) {
    mesh.geometry.computeBoundingBox();
  }

  const box = mesh.geometry.boundingBox;

  if (!box) {
    return { span: Infinity, areas };
  }

  const size = box.getSize(new Vector3());
  let span = minimumSpan;

  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    const area = box.clone().applyMatrix4(matrix);

    areas.push(area);
    scaled.setFromMatrixScale(matrix).multiply(size);
    span = Math.max(span, scaled.x, scaled.y);
  }

  return { span, areas };
};

export const metalDetail = (): {
  add: (
    mesh: InstancedMesh,
    level: DetailLevel,
    build: (original: BufferGeometry) => BufferGeometry,
  ) => void;
  show: (pixelsPerMm: number, tip?: Box3) => void;
  dispose: () => void;
} => {
  const batches: { select: (scale: number, tip?: Box3) => void; dispose: () => void }[] = [];

  return {
    add(mesh, level, build) {
      const original = mesh.geometry;
      const { span, areas } = bounds(mesh);
      const threshold = detailPixels / span;
      let alternate: BufferGeometry | undefined;

      const other = () => {
        alternate ??= build(original);

        return alternate;
      };

      batches.push({
        select(scale, tip) {
          // A coarser triangle can rise above the exact contact and clip the tip.
          const underTip = tip !== undefined && areas.some((area) => tip.intersectsBox(area));

          const next = scale >= threshold || underTip ? 'full' : 'overview';
          const geometry = next === level ? original : other();

          if (geometry !== mesh.geometry) {
            mesh.geometry = geometry;
            mesh.boundingBox = null;
            mesh.boundingSphere = null;
          }
        },
        dispose() {
          mesh.geometry = original;
          alternate?.dispose();
        },
      });
    },
    show(pixelsPerMm, tip) {
      for (const batch of batches) {
        batch.select(pixelsPerMm, tip);
      }
    },
    dispose() {
      for (const batch of batches) {
        batch.dispose();
      }
    },
  };
};
