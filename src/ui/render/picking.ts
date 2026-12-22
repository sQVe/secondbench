import { Box3, Matrix4, Mesh, Ray } from 'three';
import type {
  BufferGeometry,
  Group,
  InstancedMesh,
  Intersection,
  Object3D,
  Raycaster,
} from 'three';
import { MeshBVH, ObjectBVH } from 'three-mesh-bvh';

interface Batch {
  mesh: InstancedMesh;
  instance: Mesh;
  order: number;
}

const minimumTriangles = 1000;
const verticesPerTriangle = 3;
const rounding = 0.000001;

const triangles = (geometry: BufferGeometry) => {
  const count = geometry.index?.count ?? geometry.getAttribute('position').count;

  if (count < minimumTriangles * verticesPerTriangle) {
    return null;
  }

  geometry.boundsTree ??= new MeshBVH(geometry, { indirect: true });

  return geometry.boundsTree;
};

const intersections = (mesh: Mesh, ray: Raycaster) => {
  const tree = triangles(mesh.geometry);
  const hits: Intersection[] = [];

  if (!tree) {
    Mesh.prototype.raycast.call(mesh, ray, hits);

    return hits;
  }

  // Terminal evidence refers to the original triangle vertices. Keep their order even at seams.
  tree.raycastObject3D(mesh, ray, hits);

  return hits.toSorted((a, b) => (a.faceIndex ?? 0) - (b.faceIndex ?? 0));
};

export const indexSlab = (mesh: Mesh): void => {
  triangles(mesh.geometry);

  mesh.raycast = (ray, hits) => {
    for (const hit of intersections(mesh, ray)) {
      hits.push(hit);
    }
  };
};

export const indexInstances = (group: Group, meshes: InstancedMesh[]): void => {
  if (meshes.length === 0) {
    return;
  }

  const batches = new Map<Object3D, Batch>();

  for (const [order, mesh] of meshes.entries()) {
    batches.set(mesh, { mesh, instance: new Mesh(mesh.geometry, mesh.material), order });
  }

  // Instance bounds are stored as floats in the local frame of the populated face.
  group.updateWorldMatrix(true, true);
  const tree = new ObjectBVH(group);
  const bounds = tree.getBoundingBox(new Box3());
  const margin = Math.max(1, bounds.min.length(), bounds.max.length()) * rounding;
  const matrix = new Matrix4();
  const local = new Ray();

  group.raycast = (ray, hits) => {
    matrix.copy(group.matrixWorld).invert();
    local.copy(ray.ray).applyMatrix4(matrix);
    const candidates: { batch: Batch; id: number }[] = [];

    tree.shapecast({
      intersectsBounds: (box) => local.intersectsBox(box.expandByScalar(margin)),
      intersectsObject(object, id) {
        const batch = batches.get(object);

        if (batch && object.layers.test(ray.layers)) {
          candidates.push({ batch, id });
        }
      },
    });

    candidates.sort((a, b) => a.batch.order - b.batch.order || a.id - b.id);

    for (const {
      batch: { mesh, instance },
      id,
    } of candidates) {
      mesh.getMatrixAt(id, instance.matrixWorld).premultiply(mesh.matrixWorld);

      for (const hit of intersections(instance, ray)) {
        hit.object = mesh;
        hit.instanceId = id;
        hits.push(hit);
      }
    }

    // Raycaster must skip recursive traversal after the indexed pass.
    return false;
  };
};
