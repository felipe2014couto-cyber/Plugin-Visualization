import { createEmptyScene, createSceneObject } from './SceneDocument';
import { chooseStablePortCandidate, findPipePortCandidates, findSceneOverlaps, getScenePivot, intersectWorkPlaneRay, placeBoundsOnSurface, transformSceneObjects } from './ScenePrecisionTools';

describe('Fase 4C.1 scene precision tools', () => {
  it('applies relative multi-object transforms once while respecting locked groups and layers', () => {
    const scene = createEmptyScene();
    const first = createSceneObject('motor', 1); first.id = 'first'; first.position = { x: 1, y: 0, z: 0 };
    const second = createSceneObject('motor', 2); second.id = 'second'; second.position = { x: -1, y: 0, z: 0 };
    const locked = createSceneObject('motor', 3); locked.id = 'locked'; locked.position = { x: 2, y: 0, z: 0 }; locked.groupId = 'locked-group';
    scene.objects = [first, second, locked];
    scene.groups = [{ id: 'locked-group', name: 'Bloqueado', visible: true, locked: true }];
    const rotated = transformSceneObjects(scene, ['first', 'second', 'locked'], { kind: 'rotate', value: { x: 0, y: Math.PI / 2, z: 0 }, pivot: { x: 0, y: 0, z: 0 } });
    expect(rotated.objects[0].position.x).toBeCloseTo(0);
    expect(rotated.objects[0].position.z).toBeCloseTo(-1);
    expect(rotated.objects[1].position.z).toBeCloseTo(1);
    expect(rotated.objects[2]).toBe(locked);
    const translated = transformSceneObjects(rotated, ['first', 'second'], { kind: 'translate', value: { x: 0.5, y: 1, z: -2 } });
    expect(translated.objects[0].position.x).toBeCloseTo(0.5);
    expect(translated.objects[0].position.y).toBe(1);
    expect(translated.objects[0].position.z).toBe(-3);
  });

  it('computes selection, individual, group and custom pivots', () => {
    const scene = createEmptyScene();
    const a = createSceneObject('motor', 1); a.id = 'a'; a.groupId = 'g'; a.position = { x: -2, y: 1, z: 0 };
    const b = createSceneObject('motor', 2); b.id = 'b'; b.groupId = 'g'; b.position = { x: 2, y: 3, z: 0 };
    scene.objects = [a, b]; scene.groups = [{ id: 'g', name: 'Grupo', visible: true, locked: false, pivot: { x: 4, y: 5, z: 6 } }];
    expect(getScenePivot(scene, ['a', 'b'], 'selection')).toEqual({ x: 0, y: 2, z: 0 });
    expect(getScenePivot(scene, ['a', 'b'], 'individual')).toEqual(a.position);
    expect(getScenePivot(scene, ['a', 'b'], 'group')).toEqual({ x: 4, y: 5, z: 6 });
    expect(getScenePivot(scene, ['a'], 'custom', { x: 8, y: 9, z: 10 })).toEqual({ x: 8, y: 9, z: 10 });
  });

  it('finds only nearby compatible fluid ports and retains a near-tied candidate', () => {
    const scene = createEmptyScene();
    const moving = createSceneObject('straightPipe', 1); moving.id = 'moving'; moving.position = { x: 1.1, y: 0, z: 0 };
    const target = createSceneObject('centrifugalPump', 1); target.id = 'target'; target.position = { x: 0, y: 0, z: 0 };
    const hidden = createSceneObject('centrifugalPump', 2); hidden.id = 'hidden'; hidden.visible = false; hidden.position = { x: 1, y: 0, z: 0 };
    scene.objects = [moving, target, hidden];
    const candidates = findPipePortCandidates(scene, 'moving', 2);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((candidate) => candidate.targetObjectId === 'target')).toBe(true);
    expect(chooseStablePortCandidate(candidates, candidates[1].key, 10)?.key).toBe(candidates[1].key);
  });

  it('reports broad-phase AABB overlaps with explicit exclusions', () => {
    const bounds = [
      { id: 'a', min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 2, z: 2 } },
      { id: 'b', min: { x: 1, y: 1, z: 1 }, max: { x: 3, y: 3, z: 3 } },
      { id: 'c', min: { x: 3, y: 0, z: 0 }, max: { x: 4, y: 1, z: 1 } },
    ];
    expect(findSceneOverlaps(bounds)).toEqual([{ leftId: 'a', rightId: 'b' }]);
    expect(findSceneOverlaps(bounds, ['a'])).toEqual([]);
  });

  it('intersects configurable axis planes and rests an AABB base against a surface normal', () => {
    expect(intersectWorkPlaneRay({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, { kind: 'horizontal', height: 3 })).toEqual({ x: 0, y: 3, z: 0 });
    expect(intersectWorkPlaneRay({ x: 0, y: 0, z: 4 }, { x: 0, y: 0, z: -1 }, { kind: 'vertical-xy', height: -2 })).toEqual({ x: 0, y: 0, z: -2 });
    expect(placeBoundsOnSurface({ min: { x: -1, y: 0, z: -2 }, max: { x: 1, y: 3, z: 2 } }, { x: 5, y: 3, z: 5 }, { x: 0, y: 1, z: 0 })).toEqual({ x: 5, y: 3, z: 5 });
    expect(placeBoundsOnSurface({ min: { x: -1, y: 0, z: -2 }, max: { x: 1, y: 3, z: 2 } }, { x: 5, y: 3, z: 5 }, { x: 1, y: 0, z: 0 })).toEqual({ x: 6, y: 3, z: 5 });
  });
});
