import * as THREE from 'three';
import { createEquipmentMesh, updateEquipmentAnimation } from '../equipment/EquipmentFactory';
import { createEmptyScene, createSceneObject } from '../scene/SceneDocument';
import { EQUIPMENT_DEFINITIONS, EQUIPMENT_REGISTRY } from '../equipment/EquipmentRegistry';
import { deserializeScene, serializeScene } from '../scene/SceneSerializer';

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

  it('registers 30 distinct equipment types and permits them in schema 2 scenes', () => {
    expect(EQUIPMENT_DEFINITIONS).toHaveLength(30);
    expect(new Set(EQUIPMENT_DEFINITIONS.map((item) => item.type)).size).toBe(30);
    for (const definition of EQUIPMENT_DEFINITIONS) {
      expect(EQUIPMENT_REGISTRY.get(definition.type)).toBe(definition);
      const scene = { ...createEmptyScene(), objects: [createSceneObject(definition.type, 1)] };
      expect(deserializeScene(serializeScene(scene)).objects[0].type).toBe(definition.type);
    }
  });

  it.each(EQUIPMENT_DEFINITIONS.map((definition) => definition.type))('builds a recognizable procedural model for %s', (type) => {
    const document = createSceneObject(type, 1);
    const group = createEquipmentMesh(document);
    const meshes: THREE.Object3D[] = [];
    group.traverse((object) => {if ((object as THREE.Mesh).isMesh) {meshes.push(object);}});
    expect(meshes.length).toBeGreaterThanOrEqual(2);
    if (EQUIPMENT_REGISTRY.get(type)?.ports?.length) {
      expect(meshes.filter((mesh) => mesh.name.startsWith('connection-port:')).length).toBeGreaterThan(0);
    }
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {mesh.material.forEach((material) => material.dispose());}
      else {mesh.material?.dispose();}
    });
  });

  it('animates liquid level, valve opening, hydraulic stroke and crane position', () => {
    const tank = createEquipmentMesh(createSceneObject('verticalTank', 1));
    tank.userData.liquidLevel = 65;
    updateEquipmentAnimation(tank, 'verticalTank', 0.016, 1);
    expect(tank.getObjectByName('tank-liquid')?.visible).toBe(true);
    expect(tank.getObjectByName('tank-liquid')?.scale.y).toBeGreaterThan(0.6);

    const valve = createEquipmentMesh(createSceneObject('butterflyValve', 1));
    valve.userData.valveOpening = 100;
    updateEquipmentAnimation(valve, 'butterflyValve', 0.016, 1);
    expect(valve.getObjectByName('valve-disc')?.rotation.x).toBeCloseTo(0);

    const cylinder = createEquipmentMesh(createSceneObject('hydraulicCylinder', 1));
    cylinder.userData.pistonExtension = 0.8;
    updateEquipmentAnimation(cylinder, 'hydraulicCylinder', 0.016, 1);
    expect(cylinder.getObjectByName('piston-rod')?.position.x).toBeCloseTo(0.95);

    const crane = createEquipmentMesh(createSceneObject('bridgeCrane', 1));
    crane.userData.bridgePosition = 2;
    crane.userData.trolleyPosition = -1;
    updateEquipmentAnimation(crane, 'bridgeCrane', 0.016, 1);
    expect(crane.getObjectByName('crane-trolley')?.position.x).toBe(2);
    expect(crane.getObjectByName('crane-trolley')?.position.z).toBe(-1);
  });

  it('does not share disposable materials between two equipment instances', () => {
    const first = createEquipmentMesh(createSceneObject('centrifugalPump', 1));
    const second = createEquipmentMesh(createSceneObject('centrifugalPump', 2));
    const firstMesh = first.children.find((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh;
    const secondMesh = second.children.find((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh;
    expect(firstMesh.material).not.toBe(secondMesh.material);
    const dispose = jest.spyOn(secondMesh.material as THREE.Material, 'dispose');
    first.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {mesh.material.forEach((item) => item.dispose());}
      else {mesh.material?.dispose();}
    });
    expect(dispose).not.toHaveBeenCalled();
    dispose.mockRestore();
  });

  it('applies the selected material finish and keeps it in the scene document', () => {
    const document = createSceneObject('centrifugalPump', 1);
    document.materialPreset = 'stainless-steel';
    const group = createEquipmentMesh(document);
    const material = group.children.find((child) => (child as THREE.Mesh).isMesh) as THREE.Mesh;
    expect((material.material as THREE.MeshStandardMaterial).metalness).toBe(0.9);
    expect((material.material as THREE.MeshStandardMaterial).roughness).toBe(0.22);
    const restored = deserializeScene(serializeScene({ ...createEmptyScene(), objects: [document] }));
    expect(restored.objects[0].materialPreset).toBe('stainless-steel');
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {mesh.material.forEach((item) => item.dispose());}
      else {mesh.material?.dispose();}
    });
  });
});
