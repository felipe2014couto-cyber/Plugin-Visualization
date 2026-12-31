import * as THREE from 'three';
import { getSharedResourceCounts } from '../equipment/SharedResourceCache';
import { createCustomModelGroup, createEquipmentMesh, updateCustomModelAnimations } from '../equipment/EquipmentFactory';
import { disposeSceneResources } from '../engine/ResourceManager';
import { createEmptyScene, createSceneObject } from '../scene/SceneDocument';
import { getSceneObjectPorts } from '../scene/ScenePorts';
import { deserializeScene, serializeScene, validateSceneDocument } from '../scene/SceneSerializer';
import { parseCustomModel, validateCustomModel, type CustomModelDescription } from './CustomModel';

const material = { color: '#718797', metalness: 0.8, roughness: 0.3, opacity: 1 };
const baseModel = (): CustomModelDescription => ({
  version: 1,
  name: 'Braço de teste',
  nodes: [
    { id: 'joint', kind: 'group', name: 'Junta', parentId: 'root', position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, animation: { property: 'rotation', axis: 'z', from: -0.5, to: 0.5, durationMs: 1000, repeat: 'yoyo' } },
    { id: 'segment', kind: 'mesh', name: 'Segmento', parentId: 'joint', position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, geometry: { kind: 'box', width: 2, height: 0.3, depth: 0.35 }, material },
  ],
});

describe('bounded declarative custom models', () => {
  it('accepts nested groups, transforms, custom materials, and persistent declarative animation', () => {
    expect(validateCustomModel(baseModel())).toBe(true);
    expect(parseCustomModel(baseModel())).toEqual(baseModel());
  });

  it('validates bounded parameters and node-relative ports and follows their parent transforms', () => {
    const model = baseModel();
    model.parameters = [{ id: 'length', name: 'Comprimento', type: 'number', defaultValue: 2, minimum: 0.5, maximum: 10, unit: 'm', description: 'Comprimento ilustrativo', targetNodeId: 'segment', property: 'geometry.width' }];
    model.ports = [{ id: 'inlet-custom', name: 'Entrada', kind: 'fluid', nodeId: 'segment', position: { x: 0.5, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 }, diameter: 0.3 }];
    expect(validateCustomModel(model)).toBe(true);
    const object = createSceneObject('motor', 1); object.customModel = model;
    expect(getSceneObjectPorts(object)[0].position).toEqual([1.5, 1, 0]);
    model.nodes[0].pivot = { x: 0.25, y: 0.4, z: 0 };
    expect(getSceneObjectPorts(object)[0].position).toEqual([1.5, 1, 0]);
    expect(validateCustomModel(model)).toBe(true);
    model.ports[0].direction = { x: 0, y: 0, z: 0 };
    expect(validateCustomModel(model)).toBe(false);
    model.ports[0].direction = { x: 1, y: 0, z: 0 };
    model.parameters![0].maximum = 1_001;
    expect(validateCustomModel(model)).toBe(false);
  });

  it('rejects missing parents, unknown node properties, unsupported geometry, and excessive tessellation', () => {
    const missingParent = baseModel(); missingParent.nodes[1].parentId = 'missing';
    expect(validateCustomModel(missingParent)).toBe(false);
    const unknown = baseModel(); (unknown.nodes[1] as unknown as Record<string, unknown>).shader = 'void main() {}';
    expect(validateCustomModel(unknown)).toBe(false);
    const unsupported = baseModel(); unsupported.nodes[1].geometry = { kind: 'box', width: 0, height: 1, depth: 1 };
    expect(validateCustomModel(unsupported)).toBe(false);
    const expensive = baseModel();
    expensive.nodes = Array.from({ length: 20 }, (_, index) => ({ ...baseModel().nodes[1], id: `sphere-${index}`, parentId: 'root', geometry: { kind: 'sphere', radius: 1, segments: 64, radialSegments: 64 } }));
    expect(validateCustomModel(expensive)).toBe(false);
  });

  it('builds real Three.js groups and advances yoyo animation declaratively', () => {
    const group = createCustomModelGroup(baseModel());
    const joint = group.getObjectByName('Junta');
    expect(group.getObjectByName('Segmento')).toBeDefined();
    expect(joint?.rotation.z).toBeCloseTo(-0.5);
    updateCustomModelAnimations(group, 0.5);
    expect(joint?.rotation.z).toBeCloseTo(0);
    updateCustomModelAnimations(group, 0.5);
    expect(joint?.rotation.z).toBeCloseTo(0.5);
    updateCustomModelAnimations(group, 0.5);
    expect(joint?.rotation.z).toBeCloseTo(0);
    disposeSceneResources(group);
  });

  it('preserves visible pose when a local pivot is configured and rotates children around it', () => {
    const baseline = createCustomModelGroup(baseModel());
    const baselineSegment = baseline.getObjectByName('Segmento')!;
    const baselineCenter = baselineSegment.children[0].getWorldPosition(new THREE.Vector3());
    const model = baseModel();
    model.nodes[1].pivot = { x: 0.5, y: 0, z: 0 };
    const group = createCustomModelGroup(model);
    const segment = group.getObjectByName('Segmento')!;
    const content = segment.children[0];
    group.updateMatrixWorld(true);
    const originalCenter = content.getWorldPosition(new THREE.Vector3());
    expect(originalCenter.distanceTo(baselineCenter)).toBeCloseTo(0, 7);
    segment.rotation.z = Math.PI / 2;
    group.updateMatrixWorld(true);
    const rotatedCenter = content.getWorldPosition(new THREE.Vector3());
    expect(rotatedCenter.distanceTo(originalCenter)).toBeGreaterThan(0.1);
    disposeSceneResources(group);
    disposeSceneResources(baseline);
  });

  it('integrates custom meshes into normal equipment documents and releases shared resources', () => {
    const before = getSharedResourceCounts();
    const document = createSceneObject('motor', 1);
    document.customModel = baseModel();
    document.customModel.ports = [{ id: 'test-port', name: 'Porta', kind: 'fluid', nodeId: 'segment', position: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 }, diameter: 0.3 }];
    document.bindings = [];
    document.parameters = {};
    const built = createEquipmentMesh(document);
    expect(built.userData.customModelV1).toBe(true);
    expect(built.getObjectByName('motor-housing')).toBeUndefined();
    expect(built.getObjectByName('Segmento')).toBeDefined();
    expect(built.getObjectByName('connection-port:test-port')).toBeDefined();
    expect(getSharedResourceCounts().geometries).toBeGreaterThan(before.geometries);
    disposeSceneResources(built);
    expect(getSharedResourceCounts()).toEqual(before);
  });

  it('round-trips a custom object and construction draft in schema v8 without running saved code', () => {
    const scene = createEmptyScene();
    const object = createSceneObject('motor', 1);
    object.id = 'custom-arm'; object.name = 'Braço de teste'; object.bindings = []; object.parameters = {}; object.customModel = baseModel();
    scene.objects = [object];
    scene.programming = { version: 1, apiVersion: 1, mode: 'javascript', constructionMode: 'scene', html: '', css: '', javascript: 'throw new Error("não executar ao abrir")', declarative: '{"version":1,"commands":[]}' };
    expect(validateSceneDocument(scene)).toBe(true);
    const restored = deserializeScene(serializeScene(scene));
    expect(restored.objects[0].customModel).toEqual(baseModel());
    expect(restored.programming?.constructionMode).toBe('scene');
    expect(restored.programming?.javascript).toContain('não executar');
    expect(restored.schemaVersion).toBe(11);
  });
});
