import { createSceneObject } from '../scene/SceneDocument';
import { stepSceneMotions, type SceneMotionStates } from './SceneMotions';

describe('synthetic transport and pipe-flow benchmark', () => {
  it('measures path evaluation at 10, 50, 100 and 250 equipment instances', () => {
    const output: Array<Record<string, number>> = [];
    for (const count of [10, 50, 100, 250]) {
      const heapBefore = process.memoryUsage().heapUsed;
      const pipes = Array.from({ length: Math.ceil(count / 2) }, (_, index) => ({ id: `route-${index}`, name: `Rota ${index}`, points: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 0, z: 2 }], diameter: 0.2, color: '#38aabb', opacity: 0.9, material: 'steel' as const, routing: 'manual' as const }));
      const objects = Array.from({ length: count }, (_, index) => {
        const flow = index % 2 === 1;
        const object = createSceneObject(flow ? 'centrifugalPump' : 'beltConveyor', index + 1);
        object.animations = [{ id: `motion-${index}`, name: 'Synthetic motion', enabled: true, type: flow ? 'flow' : 'transport', target: 'equipment', axis: 'y', source: 'fixed', fixedValue: 2, unit: 'number', inputMinimum: 0, inputMaximum: 10, outputMinimum: 0, outputMaximum: 5, direction: 1, frequencyHz: 0, smoothingSeconds: 0, priority: 1, qualityPolicy: 'restore', ...(flow ? { routeId: pipes[Math.floor(index / 2)].id, productKind: 'marker' as const } : { productKind: 'box' as const }), quantity: 4, spacing: 0.6, visualSize: 0.2, repeat: true }];
        return object;
      });
      let states: SceneMotionStates = {};
      const startedAt = performance.now();
      let last = stepSceneMotions(objects, pipes, {}, 0, states); states = last.states;
      for (let step = 0; step < 120; step += 1) {last = stepSceneMotions(objects, pipes, {}, 1 / 60, states); states = last.states;}
      const heapAfter = process.memoryUsage().heapUsed;
      output.push({ equipment: count, activePaths: last.activePaths, products: last.products, markers: last.markers, elapsedMs: Number((performance.now() - startedAt).toFixed(2)), heapDeltaMiB: Number(((heapAfter - heapBefore) / 1048576).toFixed(2)), evaluationPasses: 120 });
      // Repeated scene turnover drops the previous state and route references as the editor does on setScene.
      states = {}; objects.length = 0; pipes.length = 0;
    }
    console.info('SceneMotions synthetic benchmark (Node evaluator; no Three.js render/FPS/PI):', output);
    expect(output.map((item) => item.equipment)).toEqual([10, 50, 100, 250]);
    expect(output.every((item) => item.products + item.markers <= 256)).toBe(true);
  });
});
