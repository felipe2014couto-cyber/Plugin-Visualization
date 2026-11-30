import { createDefaultScene, createEmptyScene } from '../scene/SceneDocument';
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
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.dataMode).toBe('simulation');
    expect(migrated.objects).toEqual(current.objects);
  });

  it('rejects unsafe or malformed imported documents and oversized files', () => {
    expect(() => deserializeScene('{"schemaVersion":1,"javascript":"alert(1)"}')).toThrow('Schema');
    expect(() => deserializeScene('{')).toThrow('JSON válido');
    expect(() => deserializeScene(' '.repeat(5_000_001))).toThrow('5 MB');
  });
});
