import { createSceneObject } from '../scene/SceneDocument';
import { evaluateBehaviorRules } from './BehaviorRules';

describe('behavior evaluator synthetic benchmark', () => {
  it.each([10, 50, 100, 250])('measures %i equipment with 8 properties and 4 rules each', (count) => {
    const objects = Array.from({ length: count }, (_, index) => {
      const object = createSceneObject('motor', index + 1);
      object.id = `benchmark-${index}`;
      object.operationalProperties = Array.from({ length: 8 }, (_item, propertyIndex) => ({ id: `p${propertyIndex}`, name: `Property ${propertyIndex}`, description: '', type: 'number' as const, initialValue: index + propertyIndex, origin: 'simulation' as const }));
      object.behaviorRules = Array.from({ length: 4 }, (_item, ruleIndex) => ({ id: `r${ruleIndex}`, name: `Rule ${ruleIndex}`, enabled: true, priority: ruleIndex, condition: { kind: 'comparison' as const, propertyId: `p${ruleIndex}`, operator: 'gte' as const, value: index + ruleIndex }, actions: [{ target: 'equipment' as const, attribute: 'emissiveIntensity' as const, value: 1 + ruleIndex }] }));
      return object;
    });
    const start = performance.now();
    const first = evaluateBehaviorRules(objects, {});
    const elapsedMs = performance.now() - start;
    const second = evaluateBehaviorRules(objects, {});
    const unchangedResults = JSON.stringify(first.byObject) === JSON.stringify(second.byObject);
    expect(first.active).toBe(count * 4);
    expect(unchangedResults).toBe(true);
    console.info(`[vision3d behavior benchmark] ${JSON.stringify({ equipment: count, rules: count * 4, actionsResolved: first.applied, unchangedResolvedOutputs: unchangedResults, elapsedMs: Number(elapsedMs.toFixed(3)) })}`);
  });
});
