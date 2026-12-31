import { createSceneObject } from '../scene/SceneDocument';
import { operationalPropertyRuntimeKey, type OperationalPropertyRuntimeState } from '../data/OperationalPropertyRuntime';
import { stepSceneAnimations, type SceneAnimationDefinition, type SceneAnimationRuntimeStates } from './SceneAnimations';

const benchmarkAnimation = (id: string, type: SceneAnimationDefinition['type'], index: number): SceneAnimationDefinition => ({
  id, name: id, enabled: true, type, target: 'equipment', axis: (['x','y','z'] as const)[index % 3],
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
});
