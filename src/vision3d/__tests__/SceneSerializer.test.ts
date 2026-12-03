import { createDefaultScene, createEmptyScene, createSceneObject } from '../scene/SceneDocument';
import { deserializeScene, serializeScene, validateSceneDocument } from '../scene/SceneSerializer';

describe('vision3d scene documents', () => {
  it('serializes and restores the industrial demonstration with all equipment and bindings', () => {
    const original = createDefaultScene();
    const restored = deserializeScene(serializeScene(original));
    expect(restored).toEqual(original);
    expect(restored.objects.map((object) => object.type)).toEqual(['conveyor', 'motor', 'motor', 'roller', 'roller', 'roller', 'roller', 'furnace', 'sheet', 'coil', 'coil']);
    expect(restored.objects.find((object) => object.type === 'furnace')?.bindings[0].property).toBe('temperature');
  });

  it('creates and restores a blank scene ready for equipment placement', () => {
    const empty = createEmptyScene();
    expect(deserializeScene(serializeScene(empty))).toEqual(empty);
    expect(empty.objects).toHaveLength(0);
  });

  it('rejects unsupported schema versions and duplicate object identifiers', () => {
    const scene = createDefaultScene();
    expect(validateSceneDocument({ ...scene, schemaVersion: 99 })).toBe(false);
    expect(validateSceneDocument({ ...scene, objects: [scene.objects[0], { ...scene.objects[1], id: scene.objects[0].id }] })).toBe(false);
  });

  it('migrates the phase one schema without losing objects or bindings', () => {
    const current = createDefaultScene();
    const { dataMode: _dataMode, pollingIntervalMs: _polling, showLabels: _labels, historicalAt: _historicalAt, ...phaseOne } = current;
    const migrated = deserializeScene(JSON.stringify({ ...phaseOne, schemaVersion: 1 }));
    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.dataMode).toBe('simulation');
    expect(migrated.objects).toEqual(current.objects);
  });

  it('migrates schema v2 groups/layers defaults and preserves saved connections', () => {
    const current = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1);
    const pipe = createSceneObject('straightPipe', 1);
    pump.id = 'pump-v2'; pipe.id = 'pipe-v2';
    current.objects = [pump, pipe];
    current.connections = [{ id: 'connection-v2', from: { objectId: pump.id, portId: 'outlet' }, to: { objectId: pipe.id, portId: 'inlet' } }];
    const legacy = { ...current, schemaVersion: 2, groups: undefined, layers: undefined, objects: current.objects.map(({ layerId: _layer, ...object }) => object) };
    const migrated = deserializeScene(JSON.stringify(legacy));
    expect(migrated.schemaVersion).toBe(3);
    expect(migrated.connections).toEqual(current.connections);
    expect(migrated.layers).toEqual([{ id: 'layer-equipment', name: 'Equipamentos', visible: true, locked: false }]);
    expect(migrated.objects.every((object) => object.layerId === 'layer-equipment')).toBe(true);
  });

  it('rejects unsafe or malformed imported documents and oversized files', () => {
    expect(() => deserializeScene('{"schemaVersion":1,"javascript":"alert(1)"}')).toThrow('Schema');
    expect(() => deserializeScene('{')).toThrow('JSON válido');
    expect(() => deserializeScene(' '.repeat(5_000_001))).toThrow('5 MB');
  });

  it('persists compatible equipment connections and validates endpoint references', () => {
    const scene = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1);
    const pipe = createSceneObject('straightPipe', 1);
    pump.id = 'pump-1'; pipe.id = 'pipe-1';
    scene.objects = [pump, pipe];
    scene.connections = [{ id: 'link-1', from: { objectId: pump.id, portId: 'outlet' }, to: { objectId: pipe.id, portId: 'inlet' } }];
    const restored = deserializeScene(serializeScene(scene));
    expect(restored.connections).toEqual(scene.connections);
    expect(validateSceneDocument({ ...scene, connections: [{ ...scene.connections[0], from: { objectId: 'missing', portId: 'outlet' } }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, connections: [{ ...scene.connections[0], to: { objectId: 'pipe-1', portId: 'missing' } }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, connections: [...scene.connections, { ...scene.connections[0], id: 'link-2', from: scene.connections[0].to, to: scene.connections[0].from }] })).toBe(false);
  });

  it('rejects connections across incompatible port kinds and self connections', () => {
    const scene = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1);
    const conveyor = createSceneObject('beltConveyor', 1);
    pump.id = 'pump-1'; conveyor.id = 'belt-1';
    scene.objects = [pump, conveyor];
    expect(validateSceneDocument({ ...scene, connections: [{ id: 'bad-kind', from: { objectId: pump.id, portId: 'inlet' }, to: { objectId: conveyor.id, portId: 'inlet' } }] })).toBe(false);
    expect(validateSceneDocument({ ...scene, connections: [{ id: 'self', from: { objectId: pump.id, portId: 'inlet' }, to: { objectId: pump.id, portId: 'outlet' } }] })).toBe(false);
  });
});
