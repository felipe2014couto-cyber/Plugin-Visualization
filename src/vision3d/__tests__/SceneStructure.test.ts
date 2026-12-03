import { createEmptyScene, createSceneObject } from '../scene/SceneDocument';
import { descendantObjectIds, duplicateSceneObjects, groupObjects, isObjectEffectivelyVisible, isObjectLocked, moveObjectsToLayer, reparentGroup, setGroupState, setLayerState, toggleObjectSelection, ungroupScene } from '../scene/SceneStructure';

describe('scene groups and layers', () => {
  it('supports additive and replace selection semantics', () => {
    expect(toggleObjectSelection([], 'a')).toEqual(['a']);
    expect(toggleObjectSelection(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(toggleObjectSelection(['a', 'b'], 'a', true)).toEqual(['b']);
    expect(toggleObjectSelection(['a'], undefined, true)).toEqual(['a']);
  });
  it('groups and ungroups equipment without changing its world transforms', () => {
    const scene = createEmptyScene();
    const first = createSceneObject('motor', 1);
    const second = createSceneObject('centrifugalPump', 2);
    first.position = { x: 1, y: 2, z: 3 };
    second.position = { x: -4, y: 0.5, z: 8 };
    scene.objects = [first, second];
    const worldTransforms = scene.objects.map((item) => ({ position: { ...item.position }, rotation: { ...item.rotation }, scale: { ...item.scale } }));

    const grouped = groupObjects(scene, [first.id, second.id], 'group-a', 'Linha A');
    expect(grouped.objects.map((item) => item.groupId)).toEqual(['group-a','group-a']);
    expect(grouped.objects.map(({ position, rotation, scale }) => ({ position, rotation, scale }))).toEqual(worldTransforms);
    expect(descendantObjectIds(grouped, 'group-a')).toEqual([first.id, second.id]);

    const ungrouped = ungroupScene(grouped, 'group-a');
    expect(ungrouped.groups).toEqual([]);
    expect(ungrouped.objects.map((item) => item.groupId)).toEqual([undefined, undefined]);
    expect(ungrouped.objects.map(({ position, rotation, scale }) => ({ position, rotation, scale }))).toEqual(worldTransforms);
  });

  it('rejects group cycles and respects inherited visibility and lock state', () => {
    const scene = createEmptyScene();
    const object = createSceneObject('motor', 1);
    scene.objects = [object];
    const nextObject = { ...createSceneObject('motor', 2), groupId: 'parent' };
    scene.objects = [object, nextObject];
    const grouped = groupObjects(scene, [object.id, nextObject.id], 'parent', 'Parent');
    grouped.objects = grouped.objects.map((item) => item.id === nextObject.id ? { ...item, groupId: 'child' } : item);
    grouped.groups.push({ id: 'child', name: 'Child', parentId: 'parent', visible: true, locked: false });
    const cyclic = reparentGroup(grouped, 'parent', 'child');
    expect(cyclic.groups.find((group) => group.id === 'parent')?.parentId).toBeUndefined();

    const hidden = setGroupState(grouped, 'parent', { visible: false });
    expect(isObjectEffectivelyVisible(hidden, object)).toBe(false);
    const locked = setGroupState(grouped, 'parent', { locked: true });
    expect(isObjectLocked(locked, object)).toBe(true);
  });

  it('moves editable objects between layers but skips locked objects and layers', () => {
    const scene = createEmptyScene();
    scene.layers.push({ id: 'layer-pipes', name: 'Tubulações', visible: true, locked: false });
    const editable = createSceneObject('motor', 1);
    const locked = { ...createSceneObject('centrifugalPump', 2), locked: true };
    scene.objects = [editable, locked];
    const moved = moveObjectsToLayer(scene, [editable.id, locked.id], 'layer-pipes');
    expect(moved.objects[0].layerId).toBe('layer-pipes');
    expect(moved.objects[1].layerId).toBe('layer-equipment');
    const hidden = setLayerState(moved, 'layer-pipes', { visible: false });
    expect(isObjectEffectivelyVisible(hidden, editable)).toBe(false);
    const lockedLayer = setLayerState(moved, 'layer-pipes', { locked: true });
    const blockedMove = moveObjectsToLayer(lockedLayer, [editable.id], 'layer-equipment');
    expect(blockedMove.objects[0].layerId).toBe('layer-pipes');
  });

  it('duplicates with fresh IDs and explicitly includes or omits bindings', () => {
    const scene = createEmptyScene();
    const pump = createSceneObject('centrifugalPump', 1);
    const pipe = createSceneObject('straightPipe', 2);
    scene.objects = [pump, pipe];
    scene.connections = [{ id: 'link', from: { objectId: pump.id, portId: 'outlet' }, to: { objectId: pipe.id, portId: 'inlet' } }];
    let sequence = 0;
    const createId = () => `copy-${++sequence}`;

    const noBindings = duplicateSceneObjects(scene, [pump.id, pipe.id], false, createId);
    expect(noBindings.scene.objects.slice(2).every((object) => object.bindings.length === 0)).toBe(true);
    expect(noBindings.scene.connections).toHaveLength(2);
    expect(noBindings.scene.connections![1].from.objectId).toBe(noBindings.duplicatedIds[0]);
    expect(noBindings.scene.connections![1].to.objectId).toBe(noBindings.duplicatedIds[1]);

    const withBindings = duplicateSceneObjects(scene, [pump.id], true, (oldId) => `new-${oldId}`);
    expect(withBindings.scene.objects[2].bindings).toEqual(pump.bindings);
  });
});
