import * as THREE from 'three';
jest.mock('three/examples/jsm/controls/OrbitControls.js', () => ({ OrbitControls: class OrbitControls {} }));
jest.mock('three/examples/jsm/controls/TransformControls.js', () => ({ TransformControls: class TransformControls {} }));
import { createEquipmentMesh, updateEquipmentAlarm, updateEquipmentAnimation } from '../equipment/EquipmentFactory';
import { stepSceneAnimations } from '../behaviors/SceneAnimations';
import { acquireSharedMaterial, getSharedResourceCounts, releaseSharedMaterial } from '../equipment/SharedResourceCache';
import { createSceneObject } from '../scene/SceneDocument';
import { disposeSceneResources } from './ResourceManager';
import { SceneEngine } from './SceneEngine';

interface HarnessGroup {
  id: string;
  group: THREE.Group;
  document?: ReturnType<typeof createSceneObject>;
}

type TestPatch = { color?: string; opacity?: number; emissive?: string; emissiveIntensity?: number };

function createEngineHarness(groups: HarnessGroup[] = []): SceneEngine {
  const engine = Object.create(SceneEngine.prototype) as SceneEngine;
  const scene = new THREE.Scene();
  const objects = new Map(groups.map(({ id, group, document }, index) => [id, { document: document ?? createSceneObject('motor', index + 1), group }]));
  groups.forEach(({ group }) => scene.add(group));
  Object.assign(engine as unknown as Record<string, unknown>, {
    scene,
    objects,
    scenePipes: [],
    motionObjects: new Map(),
    motionPool: [],
    motionGeometry: new Map(),
    motionMaterials: new Map(),
    motionRuntimeStates: {},
    motionDiagnostics: { activeMotionPaths: 0, transportAnimations: 0, flowAnimations: 0, transientProducts: 0, flowMarkers: 0, invalidMotionReferences: 0, motionLimitsReached: 0, pausedMotions: 0 },
    runtimeOverrides: new Map(),
    behaviorOverrides: new Map(),
    behaviorPatches: new Map(),
    behaviorTargetPatches: new Map(),
    animationRuntimeStates: {},
    animationTransformSnapshots: new Map(),
    animationMaterialScopes: new Map(),
    animationVisibilitySnapshots: new Map(),
    animationPreviewMode: 'running',
    operationalRuntime: {},
    simulationPlaying: true,
    runtimeScaleFactors: new Map(),
    runtimeMaterialScopes: new Map(),
    runtimeLabelSnapshots: new Map(),
    bindingValues: new Map(groups.map(({ id }) => [id, new Map()])),
    structure: { groups: [], layers: [] },
    simulationTemperature: undefined,
  });
  return engine;
}

function apply(engine: SceneEngine, id: string, group: THREE.Group, patch: TestPatch): void {
  void group;
  (engine as unknown as { applyRuntimeOverride: (id: string, patch: TestPatch) => void }).applyRuntimeOverride(id, patch);
}

function restore(engine: SceneEngine, id: string): void {
  (engine as unknown as { clearRuntimeOverride: (id: string) => void }).clearRuntimeOverride(id);
}

function mesh(material: THREE.Material | THREE.Material[]): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(), material);
}

describe('SceneEngine runtime material restoration', () => {
  it('deduplicates a material shared by multiple meshes in one equipment', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59', opacity: 0.72, transparent: true, depthWrite: false });
    const group = new THREE.Group(); group.add(mesh(material), new THREE.Mesh(new THREE.SphereGeometry(), material));
    const engine = createEngineHarness([{ id: 'equipment-a', group }]);

    apply(engine, 'equipment-a', group, { color: '#22c55e', opacity: 0.4 });
    restore(engine, 'equipment-a');

    expect(material.color.getHexString()).toBe('173b59');
    expect(material.opacity).toBe(0.72);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect((group.children[0] as THREE.Mesh).material).toBe(material);
  });

  it('isolates an equipment runtime override from another equipment using the same material', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59' });
    const first = new THREE.Group(); first.add(mesh(material));
    const second = new THREE.Group(); second.add(mesh(material));
    const engine = createEngineHarness([{ id: 'equipment-a', group: first }, { id: 'equipment-b', group: second }]);

    apply(engine, 'equipment-a', first, { color: '#22c55e' });
    const temporary = (first.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(temporary).not.toBe(material);
    expect(temporary.color.getHexString()).toBe('22c55e');
    expect(material.color.getHexString()).toBe('173b59');
    expect((second.children[0] as THREE.Mesh).material).toBe(material);
    restore(engine, 'equipment-a');

    expect((first.children[0] as THREE.Mesh).material).toBe(material);
    expect((second.children[0] as THREE.Mesh).material).toBe(material);
    expect(material.color.getHexString()).toBe('173b59');
  });

  it('isolates both selected equipments independently when they originally shared a material', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59' });
    const first = new THREE.Group(); first.add(mesh(material));
    const second = new THREE.Group(); second.add(mesh(material));
    const engine = createEngineHarness([{ id: 'equipment-a', group: first }, { id: 'equipment-b', group: second }]);

    apply(engine, 'equipment-a', first, { color: '#22c55e' });
    apply(engine, 'equipment-b', second, { color: '#f97316' });
    expect(((first.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString()).toBe('22c55e');
    expect(((second.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString()).toBe('f97316');
    restore(engine, 'equipment-a'); restore(engine, 'equipment-b');
    expect((first.children[0] as THREE.Mesh).material).toBe(material);
    expect((second.children[0] as THREE.Mesh).material).toBe(material);
    expect(material.color.getHexString()).toBe('173b59');
  });

  it('restores all equipment scopes through the shared Stop/module-exit cleanup path', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59' });
    const first = new THREE.Group(); first.add(mesh(material));
    const second = new THREE.Group(); second.add(mesh(material));
    const engine = createEngineHarness([{ id: 'equipment-a', group: first }, { id: 'equipment-b', group: second }]);
    apply(engine, 'equipment-a', first, { color: '#22c55e' });
    apply(engine, 'equipment-b', second, { color: '#f97316' });

    (engine as unknown as { clearRuntimeOverrides: () => void }).clearRuntimeOverrides();

    expect((first.children[0] as THREE.Mesh).material).toBe(material);
    expect((second.children[0] as THREE.Mesh).material).toBe(material);
    expect(material.color.getHexString()).toBe('173b59');
    expect((engine as unknown as { runtimeMaterialScopes: Map<string, unknown> }).runtimeMaterialScopes.size).toBe(0);
  });

  it('preserves distinct original colors and material presets in a material array', () => {
    const steel = new THREE.MeshStandardMaterial({ color: '#31516d', metalness: 0.92, roughness: 0.16 });
    const rubber = new THREE.MeshStandardMaterial({ color: '#222831', metalness: 0.05, roughness: 0.81 });
    const group = new THREE.Group(); group.add(mesh([steel, rubber]));
    const engine = createEngineHarness([{ id: 'equipment-a', group }]);

    apply(engine, 'equipment-a', group, { color: '#22c55e' }); restore(engine, 'equipment-a');
    expect(steel.color.getHexString()).toBe('31516d'); expect(steel.metalness).toBe(0.92); expect(steel.roughness).toBe(0.16);
    expect(rubber.color.getHexString()).toBe('222831'); expect(rubber.metalness).toBe(0.05); expect(rubber.roughness).toBe(0.81);
  });

  it('restores the baseline after repeated color updates in one execution', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59' });
    const group = new THREE.Group(); group.add(mesh(material)); const engine = createEngineHarness([{ id: 'equipment-a', group }]);
    apply(engine, 'equipment-a', group, { color: '#22c55e' });
    apply(engine, 'equipment-a', group, { color: '#f97316' });
    expect(material.color.getHexString()).toBe('f97316'); restore(engine, 'equipment-a');
    expect(material.color.getHexString()).toBe('173b59');
  });

  it('restores color, opacity, transparency and depth write together', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59', opacity: 0.72, transparent: true, depthWrite: false });
    const group = new THREE.Group(); group.add(mesh(material)); const engine = createEngineHarness([{ id: 'equipment-a', group }]);
    apply(engine, 'equipment-a', group, { color: '#22c55e', opacity: 0.35 });
    expect(material.opacity).toBe(0.35); expect(material.transparent).toBe(true); expect(material.depthWrite).toBe(false);
    restore(engine, 'equipment-a');
    expect(material.color.getHexString()).toBe('173b59'); expect(material.opacity).toBe(0.72);
    expect(material.transparent).toBe(true); expect(material.depthWrite).toBe(false);
  });

  it('applies declarative emissive state to one instance and restores its baseline', () => {
    const firstMaterial = new THREE.MeshStandardMaterial({ color: '#173b59', emissive: '#102030', emissiveIntensity: 0.2 });
    const secondMaterial = firstMaterial;
    const first = new THREE.Group(); first.add(mesh(firstMaterial));
    const second = new THREE.Group(); second.add(mesh(secondMaterial));
    const engine = createEngineHarness([{ id: 'equipment-a', group: first }, { id: 'equipment-b', group: second }]);
    (engine as unknown as { setBehaviorOverrides: (overrides: Record<string, TestPatch>) => void }).setBehaviorOverrides({ 'equipment-a': { emissive: '#ff0000', emissiveIntensity: 0.8 } });
    const firstMesh = first.children[0] as THREE.Mesh;
    expect((firstMesh.material as THREE.MeshStandardMaterial).emissive.getHexString()).toBe('ff0000');
    const secondMesh = second.children[0] as THREE.Mesh;
    expect((secondMesh.material as THREE.MeshStandardMaterial).emissive.getHexString()).toBe('102030');
    (engine as unknown as { setBehaviorOverrides: (overrides: Record<string, TestPatch>) => void }).setBehaviorOverrides({});
    expect(firstMaterial.emissive.getHexString()).toBe('102030');
    expect(firstMaterial.emissiveIntensity).toBe(0.2);
  });

  it('applies and restores an isolated custom subpart target', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59' });
    const node = mesh(material); node.userData.customNodeId = 'housing';
    const group = new THREE.Group(); group.add(node);
    const engine = createEngineHarness([{ id: 'equipment-a', group }]);
    (engine as unknown as { setBehaviorTargetOverrides: (overrides: Record<string, Record<string, TestPatch & { rotation?: { x: number; y: number; z: number } }>>) => void }).setBehaviorTargetOverrides({ 'equipment-a': { housing: { color: '#ff0000', rotation: { x: 0, y: 0, z: 1 } } } });
    expect((node.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ff0000');
    expect(node.rotation.z).toBe(1);
    (engine as unknown as { setBehaviorTargetOverrides: (overrides: Record<string, Record<string, TestPatch>>) => void }).setBehaviorTargetOverrides({});
    expect((node.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('173b59');
    expect(node.rotation.z).toBe(0);
  });

  it('applies data-driven motion in the shared engine frame and restores the base pose without mutating the document', () => {
    const document = createSceneObject('motor', 1);
    document.id = 'animated-motor';
    document.animations = [{ id: 'shaft', name: 'Eixo', enabled: true, type: 'continuous-rotation', target: 'equipment', axis: 'y', source: 'fixed', fixedValue: 60, unit: 'rpm', inputMinimum: 0, inputMaximum: 3000, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 10, qualityPolicy: 'restore' }];
    const group = new THREE.Group();
    const engine = createEngineHarness([{ id: document.id, group, document }]);
    const applyFrame = (engine as unknown as { applyDeclarativeAnimations: (delta: number) => void }).applyDeclarativeAnimations;
    expect(stepSceneAnimations([document], {}, 0.05).byObject[document.id]?.rotation?.y).toBeCloseTo(Math.PI * 0.1, 7);
    const before = JSON.stringify(document);
    applyFrame.call(engine, 0.05);
    expect(group.rotation.y).toBeCloseTo(Math.PI * 0.1, 7);
    applyFrame.call(engine, 0.05);
    expect(group.rotation.y).toBeCloseTo(Math.PI * 0.2, 7);
    (engine as unknown as { behaviorPatches: Map<string, unknown> }).behaviorPatches.set(document.id, { rotation: { x: 0, y: 1, z: 0 } });
    applyFrame.call(engine, 0.05);
    expect(group.rotation.y).toBe(1);
    (engine as unknown as { behaviorPatches: Map<string, unknown> }).behaviorPatches.clear();
    group.rotation.y = 0;
    applyFrame.call(engine, 0.05);
    document.animations[0].enabled = false;
    applyFrame.call(engine, 0.05);
    expect(group.rotation.y).toBe(0);
    expect(JSON.stringify(document)).not.toContain('elapsedSeconds');
    expect(JSON.parse(before).position).toEqual(document.position);
  });

  it('animates a native motor shaft independently and pauses or restores the preview', () => {
    const document = createSceneObject('motor', 14); document.id = 'motor-native-parts';
    document.animations = [{ id: 'shaft-spin', name: 'Eixo', enabled: true, type: 'continuous-rotation', target: 'native-part', targetId: 'shaft', axis: 'x', source: 'fixed', fixedValue: 60, unit: 'rpm', inputMinimum: 0, inputMaximum: 3000, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore' }];
    const group = createEquipmentMesh(document);
    const shaft = group.getObjectByName('shaft')!;
    const housing = group.getObjectByName('motor-housing')!;
    const engine = createEngineHarness([{ id: document.id, group, document }]);
    const applyFrame = (engine as unknown as { applyDeclarativeAnimations: (delta: number) => void }).applyDeclarativeAnimations;
    applyFrame.call(engine, 0.05);
    expect(shaft.rotation.x).toBeCloseTo(Math.PI * 0.1, 7);
    expect(housing.rotation.x).toBe(0);
    const pausedAngle = shaft.rotation.x;
    engine.setDeclarativeAnimationPreview('paused');
    applyFrame.call(engine, 0.05);
    expect(shaft.rotation.x).toBe(pausedAngle);
    engine.setDeclarativeAnimationPreview('stopped');
    expect(shaft.rotation.x).toBe(0);
    disposeSceneResources(group);
  });

  it('composes a custom subpart pivot with its animated local translation and restores it', () => {
    const document = createSceneObject('motor', 15); document.id = 'pivoted-model';
    document.customModel = { version: 1, name: 'Modelo articulado', nodes: [{ id: 'joint', kind: 'group', name: 'Junta', parentId: 'root', position: { x: 1, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, pivot: { x: 0.5, y: 0, z: 0 }, visible: true }] };
    document.animations = [{ id: 'slider', name: 'Deslizamento', enabled: true, type: 'translation', target: 'subpart', targetId: 'joint', axis: 'x', source: 'fixed', fixedValue: 50, unit: 'number', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore' }];
    const group = createEquipmentMesh(document);
    const joint = group.getObjectByName('Junta')!;
    const engine = createEngineHarness([{ id: document.id, group, document }]);
    const applyFrame = (engine as unknown as { applyDeclarativeAnimations: (delta: number) => void }).applyDeclarativeAnimations;
    expect(joint.position.x).toBe(1.5);
    applyFrame.call(engine, 0.05);
    expect(joint.position.x).toBeCloseTo(2, 7);
    engine.setDeclarativeAnimationPreview('stopped');
    expect(joint.position.x).toBe(1.5);
    disposeSceneResources(group);
  });

  it('animates an isolated material and restores its original color when preview stops', () => {
    const original = new THREE.MeshStandardMaterial({ color: '#173b59', emissive: '#030609', emissiveIntensity: 0.1, opacity: 0.75, transparent: true, depthWrite: false });
    const body = mesh(original); body.name = 'motor-housing';
    const group = new THREE.Group(); group.add(body);
    const document = createSceneObject('motor', 16); document.id = 'material-motor';
    document.animations = [
      { id: 'temperature-color', name: 'Temperatura', enabled: true, type: 'color', target: 'equipment', axis: 'x', source: 'fixed', fixedValue: 75, unit: 'number', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 1, colorStops: [{ value: 0, color: '#0000ff' }, { value: 100, color: '#ff0000' }], direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore' },
      { id: 'glow', name: 'Emissão', enabled: true, type: 'emission', target: 'equipment', axis: 'x', source: 'fixed', fixedValue: 50, unit: 'number', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 4, emissiveColor: '#ffaa00', direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore' },
      { id: 'opacity', name: 'Opacidade', enabled: true, type: 'opacity', target: 'equipment', axis: 'x', source: 'fixed', fixedValue: 25, unit: 'number', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore' },
      { id: 'visibility', name: 'Visibilidade', enabled: true, type: 'visibility', target: 'equipment', axis: 'x', source: 'fixed', fixedValue: 0, unit: 'number', inputMinimum: 0, inputMaximum: 1, outputMinimum: 0, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore' },
    ];
    const engine = createEngineHarness([{ id: document.id, group, document }]);
    engine.setBehaviorOverrides({ [document.id]: { color: '#00ff00' } });
    const applyFrame = (engine as unknown as { applyDeclarativeAnimations: (delta: number) => void }).applyDeclarativeAnimations;
    applyFrame.call(engine, 0.05);
    expect(original.color.getHexString()).toBe('00ff00');
    expect(original.emissive.getHexString()).toBe('ffaa00');
    expect(original.emissiveIntensity).toBe(2);
    expect(original.opacity).toBe(0.25);
    expect(group.visible).toBe(false);
    engine.setDeclarativeAnimationPreview('stopped');
    expect(original.color.getHexString()).toBe('00ff00');
    expect(original.emissive.getHexString()).toBe('030609');
    expect(original.emissiveIntensity).toBe(0.1);
    expect(original.opacity).toBe(0.75);
    expect(original.transparent).toBe(true);
    expect(original.depthWrite).toBe(false);
    expect(group.visible).toBe(true);
    engine.clearRuntimeOverrides();
    expect(original.color.getHexString()).toBe('173b59');
    disposeSceneResources(group);
  });

  it('captures the latest dynamic emissive state between successive runtime frames', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59', emissive: '#152030', emissiveIntensity: 0.1 });
    const group = new THREE.Group(); group.add(mesh(material)); const engine = createEngineHarness([{ id: 'equipment-a', group }]);
    apply(engine, 'equipment-a', group, { color: '#22c55e' });
    (engine as unknown as { restoreRuntimeMaterials: (id: string) => void }).restoreRuntimeMaterials('equipment-a');
    material.emissive.set('#bc3218'); material.emissiveIntensity = 0.83;
    apply(engine, 'equipment-a', group, { color: '#f97316' }); restore(engine, 'equipment-a');
    expect(material.color.getHexString()).toBe('173b59');
    expect(material.emissive.getHexString()).toBe('bc3218'); expect(material.emissiveIntensity).toBe(0.83);
  });

  it('supports InstancedMesh materials and restores the source material reference', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59' });
    const group = new THREE.Group(); group.add(new THREE.InstancedMesh(new THREE.BoxGeometry(), material, 3));
    const instances = group.children[0] as THREE.InstancedMesh; const engine = createEngineHarness([{ id: 'equipment-a', group }]);
    apply(engine, 'equipment-a', group, { color: '#22c55e' });
    expect((instances.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('22c55e');
    restore(engine, 'equipment-a'); expect(instances.material).toBe(material); expect(material.color.getHexString()).toBe('173b59');
  });

  it('discards runtime changes after an execution error cleanup', () => {
    const material = new THREE.MeshStandardMaterial({ color: '#173b59' });
    const group = new THREE.Group(); group.add(mesh(material)); const engine = createEngineHarness([{ id: 'equipment-a', group }]);
    apply(engine, 'equipment-a', group, { color: '#22c55e' });
    // Error, timeout and Stop all converge on SceneEngine.clearRuntimeOverride.
    restore(engine, 'equipment-a');
    expect(material.color.getHexString()).toBe('173b59');
  });

  it('releases every temporary clone and leaves cache counts stable over ten runs', () => {
    const baseline = getSharedResourceCounts(); const key = `runtime-scope-${Date.now()}`;
    const material = acquireSharedMaterial(key, () => new THREE.MeshStandardMaterial({ color: '#173b59' })) as THREE.MeshStandardMaterial;
    acquireSharedMaterial(key, () => new THREE.MeshStandardMaterial());
    const first = new THREE.Group(); first.add(mesh(material)); const second = new THREE.Group(); second.add(mesh(material));
    const engine = createEngineHarness([{ id: 'equipment-a', group: first }, { id: 'equipment-b', group: second }]);
    const clones: THREE.Material[] = [];
    const cloneSpy = jest.spyOn(material, 'clone').mockImplementation(() => {
      const clone = new THREE.MeshStandardMaterial().copy(material); clones.push(clone); return clone;
    });
    for (let cycle = 0; cycle < 10; cycle += 1) {
      apply(engine, 'equipment-a', first, { color: cycle % 2 ? '#22c55e' : '#f97316' });
      const temporary = (first.children[0] as THREE.Mesh).material as THREE.Material;
      const dispose = jest.spyOn(temporary, 'dispose'); restore(engine, 'equipment-a');
      expect(dispose).toHaveBeenCalledTimes(1); expect((first.children[0] as THREE.Mesh).material).toBe(material);
    }
    expect(cloneSpy).toHaveBeenCalledTimes(10); expect(clones).toHaveLength(10);
    expect(getSharedResourceCounts().materials).toBe(baseline.materials + 1);
    releaseSharedMaterial(material); releaseSharedMaterial(material);
    expect(getSharedResourceCounts()).toEqual(baseline);
  });

  it('reapplies the newest color binding after removing the runtime material clone', () => {
    const key = `runtime-binding-${Date.now()}`;
    const material = acquireSharedMaterial(key, () => new THREE.MeshStandardMaterial({ color: '#173b59' })) as THREE.MeshStandardMaterial;
    acquireSharedMaterial(key, () => new THREE.MeshStandardMaterial());
    const first = new THREE.Group(); first.add(mesh(material)); const second = new THREE.Group(); second.add(mesh(material));
    const engine = createEngineHarness([{ id: 'equipment-a', group: first }, { id: 'equipment-b', group: second }]);
    const bindings = (engine as unknown as { bindingValues: Map<string, Map<string, unknown>> }).bindingValues;
    bindings.get('equipment-a')?.set('color', '#bc3218');

    apply(engine, 'equipment-a', first, { color: '#22c55e' }); restore(engine, 'equipment-a');

    const boundMaterial = (first.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(boundMaterial).not.toBe(material); expect(boundMaterial.color.getHexString()).toBe('bc3218');
    expect(material.color.getHexString()).toBe('173b59');
    disposeSceneResources(first); disposeSceneResources(second);
    expect(getSharedResourceCounts().materials).toBe(0);
  });

  it('reapplies current alarms and thermal animation after Stop', () => {
    const firstDoc = createSceneObject('motor', 201); const secondDoc = createSceneObject('motor', 202);
    const first = createEquipmentMesh(firstDoc); const second = createEquipmentMesh(secondDoc);
    const engine = createEngineHarness([{ id: firstDoc.id, group: first, document: firstDoc }, { id: secondDoc.id, group: second, document: secondDoc }]);
    updateEquipmentAnimation(first, firstDoc.type, 0, 0, 1500); updateEquipmentAnimation(second, secondDoc.type, 0, 0, 1500);
    apply(engine, firstDoc.id, first, { color: '#22c55e' });
    (engine as unknown as { restoreRuntimeMaterials: (id: string) => void }).restoreRuntimeMaterials(firstDoc.id);
    updateEquipmentAnimation(first, firstDoc.type, 0, 0, 900);
    updateEquipmentAlarm(first, true);
    const bindings = (engine as unknown as { bindingValues: Map<string, Map<string, unknown>> }).bindingValues;
    bindings.get(firstDoc.id)?.set('temperature', 900); bindings.get(firstDoc.id)?.set('alarm', true);
    apply(engine, firstDoc.id, first, { color: '#f97316' }); restore(engine, firstDoc.id);

    const firstHousing = first.getObjectByName('motor-housing') as THREE.Mesh;
    const expected = createEquipmentMesh(createSceneObject('motor', 203));
    updateEquipmentAnimation(expected, 'motor', 0, 0, 900);
    const expectedHousing = expected.getObjectByName('motor-housing') as THREE.Mesh;
    expect((firstHousing.material as THREE.MeshStandardMaterial).color.getHex()).toEqual((expectedHousing.material as THREE.MeshStandardMaterial).color.getHex());
    expect((firstHousing.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(0);
    expect(((second.getObjectByName('motor-housing') as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString()).not.toBe('22c55e');
    expect(first.userData.alarmState).toBe(true);
    const alarmMaterial = new Set<THREE.Material>();
    first.traverse((object) => { const item = object as THREE.Mesh; if (item.isMesh) {(Array.isArray(item.material) ? item.material : [item.material]).forEach((material) => alarmMaterial.add(material));} });
    expect(Array.from(alarmMaterial).some((material) => 'emissiveIntensity' in material && (material as THREE.MeshStandardMaterial).emissiveIntensity === 0.38)).toBe(true);
    disposeSceneResources(first); disposeSceneResources(second); disposeSceneResources(expected);
  });
});
