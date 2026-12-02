import * as THREE from 'three';

export function disposeSceneResources(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) {geometries.add(mesh.geometry);}
    const meshMaterials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    meshMaterials.forEach((material) => {
      // A component (for example a conveyor belt) can attach one material to
      // several meshes. Collect first so a shared resource is released once.
      materials.add(material);
    });
  });
  materials.forEach((material) => Object.values(material).forEach((value) => {
    if (value instanceof THREE.Texture) {textures.add(value);}
  }));
  textures.forEach((texture) => texture.dispose());
  materials.forEach((material) => material.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}
