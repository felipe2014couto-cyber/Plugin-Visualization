import * as THREE from 'three';

type RuntimeVisualMaterial = THREE.Material & {
  color?: THREE.Color;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
};

interface MaterialSnapshot {
  material: RuntimeVisualMaterial;
  color?: THREE.Color;
  opacity: number;
  transparent: boolean;
  depthWrite: boolean;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
}

export interface RuntimeMaterialPatch {
  color?: string;
  opacity?: number;
  emissive?: string;
  emissiveIntensity?: number;
}

function materialsOf(mesh: THREE.Mesh): THREE.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function isWithin(object: THREE.Object3D, group: THREE.Object3D): boolean {
  let parent: THREE.Object3D | null = object;
  while (parent) {
    if (parent === group) {return true;}
    parent = parent.parent;
  }
  return false;
}

/** Returns materials used outside an equipment group without changing the shared-resource cache. */
export function collectExternalMaterials(root: THREE.Object3D, group: THREE.Object3D): Set<THREE.Material> {
  const result = new Set<THREE.Material>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || isWithin(mesh, group)) {return;}
    materialsOf(mesh).forEach((material) => result.add(material));
  });
  return result;
}

/** Temporarily isolates only externally shared materials while runtime overrides are active. */
export class RuntimeMaterialScope {
  private readonly originalMaterials = new Map<THREE.Material, THREE.Material>();
  private readonly temporaryMaterials = new Set<THREE.Material>();
  private readonly snapshots = new Map<THREE.Material, MaterialSnapshot>();
  private readonly hadIsolationFlag: boolean;
  private readonly originalIsolationFlag: unknown;
  private isolationInitialized = false;

  constructor(private readonly group: THREE.Object3D) {
    this.hadIsolationFlag = Object.prototype.hasOwnProperty.call(group.userData, 'materialsIsolated');
    this.originalIsolationFlag = group.userData.materialsIsolated;
  }

  apply(patch: RuntimeMaterialPatch, collectExternal: () => Set<THREE.Material>): void {
    if (!this.isolationInitialized) {
      this.isolateSharedMaterials(collectExternal());
      this.isolationInitialized = true;
    }

    const unique = new Map<THREE.Material, RuntimeVisualMaterial>();
    this.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {materialsOf(mesh).forEach((material) => unique.set(material, material as RuntimeVisualMaterial));}
    });

    this.snapshots.clear();
    unique.forEach((material) => {
      this.snapshots.set(material, {
        material,
        ...(material.color ? { color: material.color.clone() } : {}),
        opacity: material.opacity,
        transparent: material.transparent,
        depthWrite: material.depthWrite,
        ...(material.emissive ? { emissive: material.emissive.clone() } : {}),
        ...(typeof material.emissiveIntensity === 'number' ? { emissiveIntensity: material.emissiveIntensity } : {}),
      });
    });

    this.snapshots.forEach(({ material }) => {
      if (patch.color && material.color) {material.color.set(patch.color);}
      if (patch.emissive && material.emissive) {material.emissive.set(patch.emissive);}
      if (patch.emissiveIntensity !== undefined && 'emissiveIntensity' in material) {material.emissiveIntensity = patch.emissiveIntensity;}
      if (patch.opacity !== undefined) {
        material.opacity = patch.opacity;
        material.transparent = patch.opacity < 1;
        material.depthWrite = patch.opacity === 1;
        material.needsUpdate = true;
      }
    });
  }

  restoreProperties(): void {
    this.snapshots.forEach(({ material, color, opacity, transparent, depthWrite, emissive, emissiveIntensity }) => {
      if (color) {material.color?.copy(color);}
      material.opacity = opacity;
      material.transparent = transparent;
      material.depthWrite = depthWrite;
      if (emissive) {material.emissive?.copy(emissive);}
      if (emissiveIntensity !== undefined && 'emissiveIntensity' in material) {material.emissiveIntensity = emissiveIntensity;}
      material.needsUpdate = true;
    });
    this.snapshots.clear();
  }

  restoreReferences(): void {
    this.restoreProperties();
    if (this.originalMaterials.size) {
      this.group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) {return;}
        const originalSlots = materialsOf(mesh).map((material) => this.originalMaterials.get(material) ?? material);
        mesh.material = Array.isArray(mesh.material) ? originalSlots : originalSlots[0];
      });
    }
    if (this.hadIsolationFlag) {this.group.userData.materialsIsolated = this.originalIsolationFlag;}
    else {delete this.group.userData.materialsIsolated;}
    this.temporaryMaterials.forEach((material) => material.dispose());
    this.temporaryMaterials.clear();
    this.originalMaterials.clear();
    this.isolationInitialized = false;
  }

  private isolateSharedMaterials(externalMaterials: Set<THREE.Material>): void {
    const replacements = new Map<THREE.Material, THREE.Material>();
    this.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) {return;}
      const isolated = materialsOf(mesh).map((material) => {
        if (!externalMaterials.has(material)) {return material;}
        let clone = replacements.get(material);
        if (!clone) {
          clone = material.clone();
          replacements.set(material, clone);
          this.originalMaterials.set(clone, material);
          this.temporaryMaterials.add(clone);
        }
        return clone;
      });
      if (isolated.some((material, index) => material !== materialsOf(mesh)[index])) {
        mesh.material = Array.isArray(mesh.material) ? isolated : isolated[0];
      }
    });
  }
}
