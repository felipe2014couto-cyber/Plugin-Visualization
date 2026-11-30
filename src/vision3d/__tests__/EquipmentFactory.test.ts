import * as THREE from 'three';
import { createEquipmentMesh } from '../equipment/EquipmentFactory';
import { createSceneObject } from '../scene/SceneDocument';

describe('vision3d procedural equipment', () => {
  it.each(['motor', 'coil', 'roller', 'conveyor', 'furnace', 'sheet'] as const)('builds an independent %s with meaningful named geometry', (type) => {
    const document = createSceneObject(type, 1);
    const group = createEquipmentMesh(document);
    const names: string[] = [];
    group.traverse((object) => { if (object.name) {names.push(object.name);} });
    expect(group.userData.objectId).toBe(document.id);
    expect(group.children.length).toBeGreaterThan(0);
    expect(names.some((name) => name.includes(type === 'conveyor' ? 'conveyor' : type === 'coil' ? 'coil' : type))).toBe(true);
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {mesh.material.forEach((material) => material.dispose());}
      else {mesh.material?.dispose();}
    });
  });
});
