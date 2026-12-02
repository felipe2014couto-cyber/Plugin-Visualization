import type * as THREE from 'three';

interface CacheEntry<T extends { dispose: () => void }> {
  key: string;
  baseKey: string;
  resource: T;
  references: number;
}

const geometries = new Map<string, CacheEntry<THREE.BufferGeometry>>();
const geometryEntries = new WeakMap<THREE.BufferGeometry, CacheEntry<THREE.BufferGeometry>>();
const materials = new Map<string, CacheEntry<THREE.Material>>();
const materialEntries = new WeakMap<THREE.Material, CacheEntry<THREE.Material>>();

function acquire<T extends { dispose: () => void }>(
  cache: Map<string, CacheEntry<T>>,
  entries: WeakMap<T, CacheEntry<T>>,
  key: string,
  baseKey: string,
  create: () => T,
): T {
  let entry = cache.get(key);
  if (!entry) {
    const resource = create();
    entry = { key, baseKey, resource, references: 0 };
    cache.set(key, entry);
    entries.set(resource, entry);
  }
  entry.references += 1;
  return entry.resource;
}

function release<T extends { dispose: () => void }>(
  cache: Map<string, CacheEntry<T>>,
  entries: WeakMap<T, CacheEntry<T>>,
  resource: T,
): boolean {
  const entry = entries.get(resource);
  if (!entry) {return false;}
  entry.references -= 1;
  if (entry.references <= 0) {
    cache.delete(entry.key);
    entries.delete(resource);
    resource.dispose();
  }
  return true;
}

export function acquireSharedGeometry<T extends THREE.BufferGeometry>(key: string, create: () => T): T {
  return acquire(geometries, geometryEntries, key, key, create) as T;
}

export function releaseSharedGeometry(geometry: THREE.BufferGeometry): boolean {
  return release(geometries, geometryEntries, geometry);
}

export function acquireSharedMaterial(key: string, create: () => THREE.Material): THREE.Material {
  return acquire(materials, materialEntries, key, key, create);
}

export function acquireSharedMaterialVariant(
  source: THREE.Material,
  variant: string,
  update: (material: THREE.Material) => void,
): THREE.Material {
  const sourceEntry = materialEntries.get(source);
  const baseKey = sourceEntry?.baseKey ?? `unshared:${variant}:${source.uuid}`;
  const key = `${baseKey}|variant:${variant}`;
  return acquire(materials, materialEntries, key, baseKey, () => {
    const clone = source.clone();
    update(clone);
    return clone;
  });
}

export function releaseSharedMaterial(material: THREE.Material): boolean {
  return release(materials, materialEntries, material);
}

export function isolateMaterial(material: THREE.Material): THREE.Material {
  const entry = materialEntries.get(material);
  if (!entry) {return material;}
  entry.references -= 1;
  if (entry.references <= 0) {
    materials.delete(entry.key);
    materialEntries.delete(material);
    return material;
  }
  return material.clone();
}

export function getSharedResourceCounts(): { geometries: number; materials: number } {
  return { geometries: geometries.size, materials: materials.size };
}
