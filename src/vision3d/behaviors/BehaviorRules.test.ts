import { createSceneObject } from '../scene/SceneDocument';
import { evaluateBehaviorRules, validateBehaviorRule, type SceneBehaviorRule } from './BehaviorRules';
import { operationalPropertyRuntimeKey, type OperationalPropertyRuntimeState } from '../data/OperationalPropertyRuntime';

const motor = () => {
  const object = createSceneObject('motor', 1);
  object.id = 'motor-a';
  object.operationalProperties = [
    { id: 'temperature', name: 'Temperatura', description: '', type: 'number', initialValue: 90, unit: '°C', origin: 'simulation' },
    { id: 'on', name: 'Ligado', description: '', type: 'boolean', initialValue: true, origin: 'fixed' },
    { id: 'mode', name: 'Estado', description: '', type: 'enum', initialValue: 'RUN', options: ['RUN', 'STOP'], origin: 'fixed' },
    { id: 'position', name: 'Posição', description: '', type: 'vector', initialValue: { x: 3, y: 4, z: 0 }, origin: 'fixed' },
  ];
  return object;
};
const rule = (condition: SceneBehaviorRule['condition'], id = 'rule-a', priority = 50, color = '#ff0000'): SceneBehaviorRule => ({ id, name: id, enabled: true, priority, condition, actions: [{ target: 'equipment', attribute: 'color', value: color }] });
const key = (property: string) => operationalPropertyRuntimeKey('motor-a', property);

describe('declarative behavior rules', () => {
  it('evaluates numeric, boolean, text, enum, vector and color comparisons', () => {
    const object = motor();
    const tests: Array<[SceneBehaviorRule['condition'], string]> = [
      [{ kind: 'comparison', propertyId: 'temperature', operator: 'gte', value: 80 }, 'true'],
      [{ kind: 'comparison', propertyId: 'on', operator: 'eq', value: true }, 'true'],
      [{ kind: 'comparison', propertyId: 'mode', operator: 'eq', value: 'RUN' }, 'true'],
      [{ kind: 'comparison', propertyId: 'position', operator: 'magnitudeGt', value: 4 }, 'true'],
    ];
    tests.forEach(([condition, expected], index) => expect(evaluateBehaviorRules([{ ...object, behaviorRules: [rule(condition, `r${index}`)] }], {}).results[0].truth).toBe(expected));
    object.operationalProperties = [{ id: 'tone', name: 'Cor', description: '', type: 'color', initialValue: '#ff0000', origin: 'fixed' }];
    expect(evaluateBehaviorRules([{ ...object, behaviorRules: [rule({ kind: 'comparison', propertyId: 'tone', operator: 'eq', value: '#ff0000' })] }], {}).active).toBe(1);
  });

  it('supports nested AND, OR and NOT and distinguishes missing data from zero', () => {
    const object = motor();
    const condition: SceneBehaviorRule['condition'] = { kind: 'and', conditions: [
      { kind: 'or', conditions: [{ kind: 'comparison', propertyId: 'temperature', operator: 'gte', value: 80 }, { kind: 'comparison', propertyId: 'temperature', operator: 'lt', value: 10 }] },
      { kind: 'not', condition: { kind: 'comparison', propertyId: 'on', operator: 'eq', value: false } },
    ] };
    expect(evaluateBehaviorRules([{ ...object, behaviorRules: [rule(condition)] }], {}).active).toBe(1);
    const values: OperationalPropertyRuntimeState = { [key('temperature')]: { value: 0, status: 'waiting', quality: 'unknown', timestamp: null, source: 'initial' } };
    expect(evaluateBehaviorRules([{ ...object, behaviorRules: [rule({ kind: 'comparison', propertyId: 'temperature', operator: 'eq', value: 0 })] }], values).indeterminate).toBe(1);
  });

  it('gates invalid PI values unless explicitly allowed and supports explicit quality conditions', () => {
    const object = motor();
    const runtime: OperationalPropertyRuntimeState = { [key('temperature')]: { value: 95, status: 'stale', quality: 'uncertain', timestamp: '2026-01-01T00:00:00.000Z', source: 'pi' } };
    const condition = { kind: 'comparison', propertyId: 'temperature', operator: 'gte', value: 80 } as const;
    expect(evaluateBehaviorRules([{ ...object, behaviorRules: [rule(condition)] }], runtime).indeterminate).toBe(1);
    expect(evaluateBehaviorRules([{ ...object, behaviorRules: [{ ...rule(condition), allowStaleOrFallback: true }] }], runtime).active).toBe(1);
    expect(evaluateBehaviorRules([{ ...object, behaviorRules: [rule({ kind: 'quality', propertyId: 'temperature', status: 'stale' })] }], runtime).active).toBe(1);
  });

  it('resolves attribute conflicts by priority then stable rule id and counts overwritten actions', () => {
    const object = motor();
    object.behaviorRules = [rule({ kind: 'comparison', propertyId: 'on', operator: 'eq', value: true }, 'z-rule', 10, '#00ff00'), rule({ kind: 'comparison', propertyId: 'on', operator: 'eq', value: true }, 'a-rule', 10, '#ff0000'), rule({ kind: 'comparison', propertyId: 'temperature', operator: 'gte', value: 80 }, 'fault', 100, '#0000ff')];
    const result = evaluateBehaviorRules([object], {});
    expect(result.byObject['motor-a'].color).toBe('#0000ff');
    expect(result.overwritten).toBe(2);
    expect(result.byObject['motor-a']).toEqual({ color: '#0000ff' });
  });

  it('applies finite transforms, rejects malformed rules and never evaluates condition strings', () => {
    const object = motor();
    object.behaviorRules = [{ ...rule({ kind: 'comparison', propertyId: 'temperature', operator: 'gte', value: 80 }), actions: [{ target: 'equipment', attribute: 'emissiveIntensity', value: 1, sourcePropertyId: 'temperature', transform: { kind: 'linear', multiplier: 0.1, offset: 0, minimum: 0, maximum: 10 } }] }];
    expect(evaluateBehaviorRules([object], {}).byObject['motor-a'].emissiveIntensity).toBe(9);
    expect(validateBehaviorRule({ ...rule({ kind: 'comparison', propertyId: 'on', operator: 'eq', value: true }), condition: { kind: 'comparison', propertyId: 'on', operator: 'eq', value: 'globalThis.alert(1)' } })).toBe(true);
    expect(evaluateBehaviorRules([{ ...object, operationalProperties: [{ id: 'on', name: 'Ligado', description: '', type: 'boolean', initialValue: true, origin: 'fixed' }], behaviorRules: [rule({ kind: 'comparison', propertyId: 'on', operator: 'eq', value: 'globalThis.alert(1)' })] }], {}).active).toBe(0);
    expect(validateBehaviorRule({ ...rule({ kind: 'comparison', propertyId: 'x', operator: 'eq', value: true }), id: 'x', actions: [] })).toBe(false);
  });
});
