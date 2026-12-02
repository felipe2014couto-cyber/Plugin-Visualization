import * as THREE from 'three';
import { createEquipmentMesh, updateEquipmentAnimation } from '../equipment/EquipmentFactory';
import { acquireSharedGeometry, acquireSharedMaterial, acquireSharedMaterialVariant, getSharedResourceCounts, releaseSharedGeometry, releaseSharedMaterial } from '../equipment/SharedResourceCache';
import { createSceneObject } from '../scene/SceneDocument';
import { disposeSceneResources } from '../engine/ResourceManager';

describe('vision3d shared resources', () => {
  it('reuses geometry and disposes it only after the final owner releases it', () => {
    const geometry = new THREE.BoxGeometry(2, 3, 4);
    const dispose = jest.spyOn(geometry, 'dispose');
    const first = acquireSharedGeometry('test-box-2-3-4', () => geometry);
    const second = acquireSharedGeometry('test-box-2-3-4', () => new THREE.BoxGeometry(2, 3, 4));

    expect(second).toBe(first);
    expect(releaseSharedGeometry(first)).toBe(true);
    expect(dispose).not.toHaveBeenCalled();
    expect(releaseSharedGeometry(second)).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('shares preset material variants and keeps their reference counts independent', () => {
    const base = new THREE.MeshStandardMaterial({ color: '#123456' });
    const baseDispose = jest.spyOn(base, 'dispose');
    acquireSharedMaterial('test-material-base', () => base);
    const sharedBase = acquireSharedMaterial('test-material-base', () => new THREE.MeshStandardMaterial());
    const first = acquireSharedMaterialVariant(sharedBase, 'test-preset', (variant) => {
      (variant as THREE.MeshStandardMaterial).roughness = 0.2;
    });
    const second = acquireSharedMaterialVariant(sharedBase, 'test-preset', () => undefined);

    expect(second).toBe(first);
    expect((first as THREE.MeshStandardMaterial).roughness).toBe(0.2);
    expect(releaseSharedMaterial(sharedBase)).toBe(true);
    expect(releaseSharedMaterial(sharedBase)).toBe(true);
    expect(baseDispose).toHaveBeenCalledTimes(1);
    expect(releaseSharedMaterial(first)).toBe(true);
    expect(releaseSharedMaterial(second)).toBe(true);
  });

  it('shares static equipment assets but isolates animated material state per equipment', () => {
    const a = createSceneObject('motor', 101);
    const b = createSceneObject('motor', 102);
    const first = createEquipmentMesh(a);
    const second = createEquipmentMesh(b);
    const baseA = first.getObjectByName('base') as THREE.Mesh;
    const baseB = second.getObjectByName('base') as THREE.Mesh;
    const housingA = first.getObjectByName('motor-housing') as THREE.Mesh;
    const housingB = second.getObjectByName('motor-housing') as THREE.Mesh;
    const sharedGeometry = baseA.geometry;
    const geometryDispose = jest.spyOn(sharedGeometry, 'dispose');
    const housingColorBefore = (housingB.material as THREE.MeshStandardMaterial).color.getHex();

    expect(baseA.geometry).toBe(baseB.geometry);
    expect(baseA.material).toBe(baseB.material);
    expect(housingA.material).not.toBe(housingB.material);
    updateEquipmentAnimation(first, 'motor', 1 / 60, 1, 1500);
    expect((housingB.material as THREE.MeshStandardMaterial).color.getHex()).toBe(housingColorBefore);

    disposeSceneResources(first);
    expect(geometryDispose).not.toHaveBeenCalled();
    disposeSceneResources(second);
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(getSharedResourceCounts()).toEqual({ geometries: 0, materials: 0 });
  });
});
