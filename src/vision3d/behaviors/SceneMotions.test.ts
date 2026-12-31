import { createSceneObject } from '../scene/SceneDocument';
import { stepSceneMotions, type SceneMotionStates } from './SceneMotions';
import { advancePathDistance, createScenePath, sampleScenePath } from './ScenePath';
import { operationalPropertyRuntimeKey } from '../data/OperationalPropertyRuntime';
import { createSceneMotionPreset } from './SceneMotionPresets';
import { validateSceneAnimation } from './SceneAnimations';

const transport = (patch: Record<string, unknown> = {}) => ({
  id: 'transport-1', name: 'Placas', enabled: true, type: 'transport' as const, target: 'equipment' as const, axis: 'y' as const,
  source: 'fixed' as const, fixedValue: 2, unit: 'number' as const, inputMinimum: 0, inputMaximum: 10, outputMinimum: 0, outputMaximum: 5,
  direction: 1 as const, frequencyHz: 0, smoothingSeconds: 0, priority: 1, qualityPolicy: 'suspend' as const, quantity: 3, spacing: 1, visualSize: 0.3,
  productKind: 'plate' as const, repeat: true, ...patch,
});

describe('ScenePath arc-length motion', () => {
  it('interpolates by traveled distance across unequal segments without changing speed', () => {
    const path = createScenePath([{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 1, y: 0, z: 4 }])!;
    expect(path.length).toBe(5);
    expect(sampleScenePath(path, 1.5).position).toEqual({ x: 1, y: 0, z: 0.5 });
    expect(sampleScenePath(path, 1.5).tangent).toEqual({ x: 0, y: 0, z: 1 });
    expect(advancePathDistance(1, 2, 0.05, path.length)).toBeCloseTo(1.1);
    expect(advancePathDistance(0.01, -2, 0.05, path.length, false)).toBe(0);
    expect(advancePathDistance(path.length - 0.01, 2, 0.05, path.length, false)).toBe(path.length);
  });

  it('supports smooth curves and reverses the tangent and progression', () => {
    const path = createScenePath([{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 0, z: 2 }], true)!;
    expect(path.points.length).toBeGreaterThan(3);
    const forward = sampleScenePath(path, path.length * 0.35, 1);
    const reverse = sampleScenePath(path, path.length * 0.35, -1);
    expect(reverse.position).toEqual(forward.position);
    expect(reverse.tangent.x).toBeCloseTo(-forward.tangent.x);
    expect(sampleScenePath(path, path.length, -1).position).toEqual(path.points[path.points.length - 1]);
  });

  it('rejects empty, degenerate, non-finite and oversized paths', () => {
    expect(createScenePath([])).toBeUndefined();
    expect(createScenePath([{ x: 1, y: 1, z: 1 }, { x: 1, y: 1, z: 1 }])).toBeUndefined();
    expect(createScenePath([{ x: 0, y: 0, z: 0 }, { x: Number.NaN, y: 0, z: 0 }])).toBeUndefined();
    expect(createScenePath(Array.from({ length: 101 }, (_, x) => ({ x, y: 0, z: 0 })))).toBeUndefined();
    expect(advancePathDistance(0, 2, Number.NaN, 10)).toBe(0);
  });
});

describe('transient transport and pipe flow runtime', () => {
  it('provides reusable simulated plate, coil and pipe-flow presets', () => {
    expect(validateSceneAnimation(createSceneMotionPreset('steel-plates', 'plates'))).toBe(true);
    expect(validateSceneAnimation(createSceneMotionPreset('steel-coils', 'coils', { speedPropertyId: 'lineSpeed' }))).toBe(true);
    expect(validateSceneAnimation(createSceneMotionPreset('pipe-flow', 'flow', { routeId: 'route-a' }))).toBe(true);
    expect(validateSceneAnimation(createSceneMotionPreset('pipe-flow', 'missing-route'))).toBe(false);
  });

  it('moves products by delta time, keeps configured spacing, wraps and pauses', () => {
    const object = createSceneObject('beltConveyor', 1);
    object.animations = [transport()];
    const start = stepSceneMotions([object], [], {}, 0);
    const next = stepSceneMotions([object], [], {}, 0.05, start.states);
    expect(next.items).toHaveLength(3);
    expect(pathLengthMinusWrap(Math.abs(next.items[0].position.x - next.items[1].position.x), 6.5)).toBeCloseTo(1);
    expect(next.states[`${object.id}\u0000transport-1`].distance).toBeCloseTo(0.1);
    const paused = stepSceneMotions([object], [], {}, 0, next.states);
    expect(paused.items[0].position).toEqual(next.items[0].position);
  });

  it('keeps distance nearly equal at 30, 60 and 120 Hz', () => {
    const object = createSceneObject('beltConveyor', 1); object.animations = [transport()];
    const distances = [30, 60, 120].map((fps) => {
      let states: SceneMotionStates = {};
      for (let frame = 0; frame < fps; frame += 1) {states = stepSceneMotions([object], [], {}, 1 / fps, states).states;}
      return states[`${object.id}\u0000transport-1`].distance;
    });
    expect(Math.max(...distances) - Math.min(...distances)).toBeLessThan(1e-6);
  });

  it('reverses continuously without teleporting products', () => {
    const object = createSceneObject('beltConveyor', 1); object.animations = [transport()];
    const forward = stepSceneMotions([object], [], {}, 0.05);
    const before = forward.items[0].position.x;
    object.animations = [transport({ direction: -1 })];
    const reverse = stepSceneMotions([object], [], {}, 0.05, forward.states);
    expect(reverse.items[0].position.x).toBeLessThan(before);
    expect(Math.abs(reverse.items[0].position.x - before)).toBeLessThan(0.2);
  });

  it('applies configured acceleration and deceleration ramps in seconds', () => {
    const object = createSceneObject('beltConveyor', 1); object.animations = [transport({ fixedValue: 5, accelerationSeconds: 1, decelerationSeconds: 1 })];
    const start = stepSceneMotions([object], [], {}, 0);
    const ramp = stepSceneMotions([object], [], {}, 0.1, start.states);
    expect(ramp.states[`${object.id}\u0000transport-1`].lastSpeed).toBeCloseTo(0.25);
    object.animations = [transport({ fixedValue: 0, accelerationSeconds: 1, decelerationSeconds: 1 })];
    const slowing = stepSceneMotions([object], [], {}, 0.1, ramp.states);
    expect(slowing.states[`${object.id}\u0000transport-1`].lastSpeed).toBeCloseTo(0);
  });

  it('uses operational input quality, signed direction and bounded item counts', () => {
    const object = createSceneObject('conveyor', 1);
    object.operationalProperties = [{ id: 'speed', name: 'Velocidade', description: '', type: 'number', origin: 'pi', initialValue: 0 }];
    object.animations = [transport({ source: 'property', sourcePropertyId: 'speed', quantity: 50 })];
    const invalid = stepSceneMotions([object], [], {}, 0.05);
    expect(invalid.items).toHaveLength(0);
    expect(invalid.paused).toBe(1);
    const key = operationalPropertyRuntimeKey(object.id, 'speed');
    const valid = stepSceneMotions([object], [], { [key]: { value: -4, status: 'valid', quality: 'good', timestamp: 't', source: 'pi' } }, 0.05);
    expect(valid.items).toHaveLength(32);
    expect(valid.items[0].direction).toBe(-1);
    expect(valid.limited).toBeGreaterThan(0);
  });

  it('distinguishes suspend, hold and restore for bad quality data', () => {
    const object = createSceneObject('beltConveyor', 1);
    object.operationalProperties = [{ id: 'speed', name: 'Velocidade', description: '', type: 'number', origin: 'pi', initialValue: 0 }];
    const propertyValues = { [operationalPropertyRuntimeKey(object.id, 'speed')]: { value: 2, status: 'valid' as const, quality: 'good' as const, timestamp: 't1', source: 'pi' as const } };
    const suspended = transport({ source: 'property', sourcePropertyId: 'speed', qualityPolicy: 'suspend' });
    object.animations = [suspended];
    const initial = stepSceneMotions([object], [], propertyValues, 0.05);
    const bad = { [operationalPropertyRuntimeKey(object.id, 'speed')]: { value: 2, status: 'bad-quality' as const, quality: 'bad' as const, timestamp: 't2', source: 'pi' as const } };
    const frozen = stepSceneMotions([object], [], bad, 0.05, initial.states);
    expect(frozen.items[0].position).toEqual(initial.items[0].position);
    expect(frozen.items[0].quality).toBe('bad-quality');
    object.animations = [transport({ source: 'property', sourcePropertyId: 'speed', qualityPolicy: 'hold' })];
    const held = stepSceneMotions([object], [], bad, 0.05, initial.states);
    expect(held.items[0].position.x).toBeGreaterThan(initial.items[0].position.x);
    object.animations = [transport({ source: 'property', sourcePropertyId: 'speed', qualityPolicy: 'restore' })];
    expect(stepSceneMotions([object], [], bad, 0.05, initial.states).items).toHaveLength(0);
  });

  it('follows a persisted curved pipe route and validates a missing reference', () => {
    const object = createSceneObject('centrifugalPump', 1);
    object.animations = [{ ...transport({ type: 'flow', productKind: 'arrow', routeId: 'route-a', quantity: 4 }), id: 'flow-a' }];
    const pipe = { id: 'route-a', name: 'Curva', points: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 2, y: 0, z: 2 }], diameter: 0.2, color: '#13aabb', opacity: 1, material: 'steel' as const, routing: 'manual' as const };
    const frame = stepSceneMotions([object], [pipe], {}, 0.05);
    expect(frame.flowAnimations).toBe(1);
    expect(frame.markers).toBe(4);
    expect(frame.items[0].opacity).toBeCloseTo(pipe.opacity);
    expect(stepSceneMotions([object], [{ ...pipe, flowVisible: false }], {}, 0.05).items).toHaveLength(0);
    const broken = stepSceneMotions([object], [], {}, 0.05);
    expect(broken.invalid).toBe(1);
    expect(broken.items).toHaveLength(0);
  });

  it('keeps instance state independent', () => {
    const first = createSceneObject('beltConveyor', 1); const second = createSceneObject('beltConveyor', 2);
    first.animations = [transport()]; second.animations = [transport()];
    const states: SceneMotionStates = {};
    const frame = stepSceneMotions([first, second], [], {}, 0.05, states);
    expect(Object.keys(frame.states)).toHaveLength(2);
    expect(frame.states[`${first.id}\u0000transport-1`].distance).toBe(frame.states[`${second.id}\u0000transport-1`].distance);
  });
});

function pathLengthMinusWrap(delta: number, length: number): number {return Math.min(delta, Math.abs(length - delta));}
