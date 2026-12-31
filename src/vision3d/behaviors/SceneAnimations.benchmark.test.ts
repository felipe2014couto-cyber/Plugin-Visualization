import { createSceneObject } from '../scene/SceneDocument';
import type { CustomModelNode } from '../programming/CustomModel';
import { operationalPropertyRuntimeKey, type OperationalPropertyRuntimeState } from '../data/OperationalPropertyRuntime';
import { stepSceneAnimations, type SceneAnimationDefinition, type SceneAnimationRuntimeStates } from './SceneAnimations';

const benchmarkAnimation = (id: string, type: SceneAnimationDefinition['type'], index: number, target: 'equipment' | 'subpart' = 'equipment'): SceneAnimationDefinition => ({
  id, name: id, enabled: true, type, target, ...(target === 'subpart' ? { targetId: `joint-${index}` } : {}), axis: (['x','y','z'] as const)[index % 3],
  source: type === 'oscillation' ? 'elapsed' : 'property', sourcePropertyId: type === 'oscillation' ? undefined : 'value',
  fixedValue: 1, unit: type === 'continuous-rotation' ? 'rpm' : type === 'angular' ? 'degrees' : 'number',
  inputMinimum: 0, inputMaximum: 100, outputMinimum: type === 'scale' ? 0.1 : 0, outputMaximum: type === 'scale' ? 1 : 1,
  direction: 1, frequencyHz: 0.25, smoothingSeconds: 0.2, priority: index, qualityPolicy: 'restore',
});

describe('synthetic SceneEngine animation workload', () => {
  it('reports update cost for 10, 50, 100, and 250 mixed animated equipment', () => {
    const result: Array<{ objects: number; evaluations: number; elapsedMs: number }> = [];
    for (const count of [10, 50, 100, 250]) {
      const objects = Array.from({ length: count }, (_item, index) => {
        const object = createSceneObject(index % 2 ? 'motor' : 'verticalTank', index + 1);
        object.id = `bench-${count}-${index}`;
        object.operationalProperties = [{ id: 'value', name: 'Valor', description: '', type: 'number', initialValue: index % 101, origin: 'simulation' }];
        object.animations = [
          benchmarkAnimation('rotation', 'continuous-rotation', index),
          benchmarkAnimation('angular', 'angular', index + 1),
          benchmarkAnimation('translation', 'translation', index + 2),
          benchmarkAnimation('scale', 'scale', index + 3),
          benchmarkAnimation('oscillation', 'oscillation', index + 1),
        ];
        return object;
      });
      const values: OperationalPropertyRuntimeState = Object.fromEntries(objects.map((object, index) => [operationalPropertyRuntimeKey(object.id, 'value'), { value: index % 101, status: 'simulated', quality: 'unknown', timestamp: null, source: 'simulation' }]));
      let states: SceneAnimationRuntimeStates = {};
      const started = performance.now();
      for (let frame = 0; frame < 120; frame += 1) {states = stepSceneAnimations(objects, values, 1 / 60, states).states;}
      result.push({ objects: count, evaluations: count * 5 * 120, elapsedMs: Math.round((performance.now() - started) * 100) / 100 });
    }
    console.info('SceneAnimations synthetic benchmark (Node harness; no GPU/FPS/network PI):', result);
    expect(result.map((item) => item.objects)).toEqual([10, 50, 100, 250]);
    expect(result.every((item) => item.evaluations === item.objects * 600 && Number.isFinite(item.elapsedMs))).toBe(true);
  });

  it('measures five independent articulated targets on 10, 50, 100, and 250 equipment', () => {
    const result: Array<{ objects: number; subparts: number; evaluations: number; elapsedMs: number }> = [];
    const types: Array<SceneAnimationDefinition['type']> = ['continuous-rotation', 'angular', 'translation', 'scale', 'oscillation'];
    for (const count of [10, 50, 100, 250]) {
      const objects = Array.from({ length: count }, (_item, index) => {
        const object = createSceneObject('motor', index + 1);
        object.id = `articulated-${count}-${index}`;
        object.customModel = {
          version: 1, name: `Harness ${index}`,
          nodes: types.map((_type, partIndex): CustomModelNode => ({
            id: `joint-${partIndex}`, kind: 'group', name: `Parte ${partIndex}`, parentId: 'root',
            position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true,
          })),
        };
        object.operationalProperties = [{ id: 'value', name: 'Valor', description: '', type: 'number', initialValue: index % 101, origin: 'simulation' }];
        object.animations = types.map((type, partIndex) => ({ ...benchmarkAnimation(`motion-${partIndex}`, type, partIndex, 'subpart'), targetId: `joint-${partIndex}` }));
        return object;
      });
      const values: OperationalPropertyRuntimeState = Object.fromEntries(objects.map((object, index) => [operationalPropertyRuntimeKey(object.id, 'value'), { value: index % 101, status: 'simulated', quality: 'unknown', timestamp: null, source: 'simulation' }]));
      let states: SceneAnimationRuntimeStates = {};
      const started = performance.now();
      for (let frame = 0; frame < 120; frame += 1) {states = stepSceneAnimations(objects, values, 1 / 60, states).states;}
      result.push({ objects: count, subparts: count * types.length, evaluations: count * types.length * 120, elapsedMs: Math.round((performance.now() - started) * 100) / 100 });
    }
    console.info('Articulated SceneAnimations synthetic benchmark (Node harness; 5 independent custom targets/object; no GPU/FPS/network PI):', result);
    expect(result.map((item) => item.objects)).toEqual([10, 50, 100, 250]);
    expect(result.every((item) => item.subparts === item.objects * 5 && item.evaluations === item.objects * 600 && Number.isFinite(item.elapsedMs))).toBe(true);
  });
});
