import * as THREE from 'three';
import { releaseSharedGeometry, releaseSharedMaterial } from '../equipment/SharedResourceCache';

export function disposeSceneResources(root: THREE.Object3D): void {
  const geometryReferences = new Map<THREE.BufferGeometry, number>();
  const materialReferences = new Map<THREE.Material, number>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) {geometryReferences.set(mesh.geometry, (geometryReferences.get(mesh.geometry) ?? 0) + 1);}
    const meshMaterials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    meshMaterials.forEach((material) => {
      materialReferences.set(material, (materialReferences.get(material) ?? 0) + 1);
    });
  });
  materialReferences.forEach((_, material) => Object.values(material).forEach((value) => {
    if (value instanceof THREE.Texture) {textures.add(value);}
  }));
  textures.forEach((texture) => texture.dispose());
  materialReferences.forEach((references, material) => {
    let shared = false;
    for (let index = 0; index < references; index += 1) {shared = releaseSharedMaterial(material) || shared;}
    if (!shared) {material.dispose();}
  });
  geometryReferences.forEach((references, geometry) => {
    let shared = false;
    for (let index = 0; index < references; index += 1) {shared = releaseSharedGeometry(geometry) || shared;}
    if (!shared) {geometry.dispose();}
  });
}
