import { alignByBounds, distributeByBounds, duplicateSceneObjectsAt, snapPosition, snapRotation, snapScale, type EditableObjectBounds } from '../scene/SceneEditingTools';
import { createEmptyScene, createSceneObject } from '../scene/SceneDocument';

const objects: EditableObjectBounds[] = [
  { id: 'a', min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 1, z: 1 }, position: { x: 1, y: 0.5, z: 0.5 } },
  { id: 'b', min: { x: 4, y: 0, z: 0 }, max: { x: 8, y: 2, z: 2 }, position: { x: 6, y: 1, z: 1 } },
  { id: 'c', min: { x: 12, y: 0, z: 0 }, max: { x: 14, y: 1, z: 1 }, position: { x: 13, y: 0.5, z: 0.5 } },
];

describe('scene construction tools', () => {
  it('snaps positions, rotations in degrees and keeps scale within safe limits', () => {
    expect(snapPosition({ x: 0.24, y: -0.26, z: 1.04 }, 0.5)).toEqual({ x: 0, y: -0.5, z: 1 });
    expect(snapRotation({ x: Math.PI / 10, y: Math.PI / 3, z: 0 }, 15)).toEqual({ x: Math.PI / 12, y: Math.PI / 3, z: 0 });
    expect(snapScale({ x: 1.24, y: 0.01, z: 120 }, 0.25)).toEqual({ x: 1.25, y: 0.05, z: 100 });
  });

  it('aligns rotated/scaled world bounds to an edge or reference and skips locked items', () => {
    const locked = { ...objects[2], locked: true };
    expect(alignByBounds([objects[0], objects[1], locked], 'y', 'start')).toEqual([
      { id: 'a', position: { x: 1, y: 0.5, z: 0.5 } },
      { id: 'b', position: { x: 6, y: 1, z: 1 } },
    ]);
    expect(alignByBounds(objects, 'x', 'center', 'a')).toEqual([
      { id: 'b', position: { x: 1, y: 1, z: 1 } },
      { id: 'c', position: { x: 1, y: 0.5, z: 0.5 } },
    ]);
  });

  it('distributes centers evenly and supports a custom gap between bounds', () => {
    expect(distributeByBounds(objects, 'x', 'centers')).toEqual([{ id: 'b', position: { x: 7, y: 1, z: 1 } }]);
    expect(distributeByBounds(objects, 'x', 'edges', 1)).toEqual([{ id: 'b', position: { x: 5, y: 1, z: 1 } }]);
  });

  it('keeps distribution extremes as anchors and refuses a locked interior object', () => {
    const anchored = [objects[0], { ...objects[1], locked: true }, objects[2]];
    expect(distributeByBounds(anchored, 'x', 'centers')).toEqual([]);
    expect(distributeByBounds([objects[0], objects[1], objects[2]], 'x', 'centers')).toEqual([{ id: 'b', position: { x: 7, y: 1, z: 1 } }]);
  });

  it('duplicates objects and groups with unique IDs, remapped internal connections and opt-in bindings', () => {
    const scene = createEmptyScene();
    const first = { ...createSceneObject('centrifugalPump', 1), id: 'pump-a', groupId: 'group-a', bindings: [{ property: 'rotationSpeed' as const, field: 'rpm', factor: 1, offset: 0, onInvalid: 'hold' as const }] };
    const second = { ...createSceneObject('straightPipe', 1), id: 'pipe-a', groupId: 'group-a' };
    const source = { ...scene, groups: [{ id: 'group-a', name: 'Linha', visible: true, locked: false }], objects: [first, second], connections: [{ id: 'connection-a', from: { objectId: first.id, portId: 'outlet' }, to: { objectId: second.id, portId: 'inlet' } }] };
    let id = 0;
    const result = duplicateSceneObjectsAt(source, [first.id, second.id], 2, 'z', 1.5, false, () => `new-${++id}`);
    expect(result.duplicatedIds).toHaveLength(4);
    expect(result.createdGroupIds).toHaveLength(2);
    expect(result.createdConnectionIds).toHaveLength(2);
    const copies = result.scene.objects.slice(2);
    expect(copies.map((object) => object.position.z)).toEqual([1.5, 1.5, 3, 3]);
    expect(copies[0].bindings).toEqual([]);
    expect(copies[0].groupId).not.toBe(first.groupId);
    expect(result.scene.connections?.slice(1).every((connection) => result.duplicatedIds.includes(connection.from.objectId) && result.duplicatedIds.includes(connection.to.objectId))).toBe(true);
  });

  it('rejects locked source objects and sequences beyond 500 objects atomically', () => {
    const scene = createEmptyScene();
    const object = { ...createSceneObject('motor', 1), id: 'locked', locked: true };
    const source = { ...scene, objects: [object] };
    expect(duplicateSceneObjectsAt(source, [object.id], 1, 'x', 1, false, () => 'copy').duplicatedIds).toEqual([]);
    const full = { ...scene, objects: Array.from({ length: 499 }, (_, index) => ({ ...createSceneObject('motor', index + 1), id: `motor-${index}` })) };
    expect(duplicateSceneObjectsAt(full, ['motor-0'], 2, 'x', 1, false, (() => { let next = 0; return () => `copy-${++next}`; })()).scene).toBe(full);
  });
});
