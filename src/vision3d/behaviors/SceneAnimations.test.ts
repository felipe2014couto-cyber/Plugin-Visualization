import { createSceneObject } from '../scene/SceneDocument';
import { operationalPropertyRuntimeKey, type OperationalPropertyRuntimeState } from '../data/OperationalPropertyRuntime';
import { stepSceneAnimations, validateSceneAnimation, validateSceneAnimations, type SceneAnimationDefinition, type SceneAnimationRuntimeStates } from './SceneAnimations';

const animation = (patch: Partial<SceneAnimationDefinition> = {}): SceneAnimationDefinition => ({
  id: 'anim-1', name: 'Rotação', enabled: true, type: 'continuous-rotation', target: 'equipment', axis: 'y',
  source: 'fixed', fixedValue: 60, unit: 'rpm', inputMinimum: 0, inputMaximum: 3000,
  outputMinimum: -1, outputMaximum: 1, direction: 1, frequencyHz: 1, smoothingSeconds: 0,
  priority: 10, qualityPolicy: 'restore', ...patch,
});

describe('declarative scene animations', () => {
  it('converts RPM and integrates by elapsed time independently of 30/60/120 FPS', () => {
    const run = (fps: number) => {
      const object = createSceneObject('motor', 1); object.animations = [animation()];
      let state: SceneAnimationRuntimeStates = {};
      for (let frame = 0; frame < fps; frame += 1) {state = stepSceneAnimations([object], {}, 1 / fps, state).states;}
      return Object.values(state)[0]?.angleRadians;
    };
    expect(run(30)).toBeCloseTo(run(60)!, 5);
    expect(run(60)).toBeCloseTo(run(120)!, 5);
    expect(run(60)).toBeCloseTo(0, 5);
  });

  it('converts linear conveyor speed to roller angular speed by radius and visual factor', () => {
    const conveyor = createSceneObject('conveyor', 1);
    conveyor.animations = [animation({ id: 'roller-01-speed', target: 'native-part', targetId: 'roller-01', axis: 'z', unit: 'meters-per-second', fixedValue: 1, inputMaximum: 10, rollerRadiusMeters: 0.15, visualSpeedFactor: 0.5 })];
    const frame = stepSceneAnimations([conveyor], {}, 0.05);
    expect(frame.byTarget[conveyor.id]?.['roller-01']?.rotation?.z).toBeCloseTo((1 / 0.15) * 0.5 * 0.05, 7);
    expect(validateSceneAnimation(animation({ unit: 'meters-per-second', rollerRadiusMeters: 0, visualSpeedFactor: 1 }))).toBe(false);
    expect(validateSceneAnimation(animation({ unit: 'meters-per-second', rollerRadiusMeters: 0.2, visualSpeedFactor: 11 }))).toBe(false);
  });

  it('maps operational values to angular, translation, and scale transforms without changing the document', () => {
    const object = createSceneObject('verticalTank', 1);
    object.position.y = 2; object.scale.y = 2;
    object.operationalProperties = [{ id: 'level', name: 'Nível', description: '', type: 'number', initialValue: 0, origin: 'simulation' }];
    object.animations = [
      animation({ id: 'valve', type: 'angular', axis: 'x', unit: 'percent', source: 'property', sourcePropertyId: 'level', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 90 }),
      animation({ id: 'fill', type: 'translation', axis: 'y', source: 'property', sourcePropertyId: 'level', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 3 }),
      animation({ id: 'scale', type: 'scale', axis: 'y', source: 'property', sourcePropertyId: 'level', inputMinimum: 0, inputMaximum: 100, outputMinimum: 0.1, outputMaximum: 1 }),
    ];
    const before = JSON.stringify(object);
    const values: OperationalPropertyRuntimeState = { [operationalPropertyRuntimeKey(object.id, 'level')]: { value: 50, status: 'simulated', quality: 'unknown', timestamp: null, source: 'simulation' } };
    const frame = stepSceneAnimations([object], values, 1 / 60);
    expect(frame.byObject[object.id]?.rotation?.x).toBeCloseTo(Math.PI / 4, 7);
    expect(frame.byObject[object.id]?.position?.y).toBeCloseTo(3.5, 7);
    expect(frame.byObject[object.id]?.scale?.y).toBeCloseTo(1.1, 7);
    expect(JSON.stringify(object)).toBe(before);
  });

  it('uses the shared declarative condition evaluator and holds the last valid transform on bad quality', () => {
    const object = createSceneObject('motor', 1);
    object.operationalProperties = [
      { id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 1200, origin: 'simulation' },
      { id: 'running', name: 'Ligado', description: '', type: 'boolean', initialValue: true, origin: 'simulation' },
    ];
    object.animations = [animation({ source: 'property', sourcePropertyId: 'rpm', qualityPolicy: 'hold', condition: { kind: 'comparison', propertyId: 'running', operator: 'eq', value: true } })];
    const good: OperationalPropertyRuntimeState = {
      [operationalPropertyRuntimeKey(object.id, 'rpm')]: { value: 1200, status: 'valid', quality: 'good', timestamp: 't1', source: 'pi' },
      [operationalPropertyRuntimeKey(object.id, 'running')]: { value: true, status: 'valid', quality: 'good', timestamp: 't1', source: 'pi' },
    };
    const first = stepSceneAnimations([object], good, 0.05);
    const bad = { ...good, [operationalPropertyRuntimeKey(object.id, 'rpm')]: { ...good[operationalPropertyRuntimeKey(object.id, 'rpm')], status: 'bad-quality' as const, quality: 'bad' as const } };
    const held = stepSceneAnimations([object], bad, 0.05, first.states);
    expect(held.byObject[object.id]?.rotation?.y).toBe(first.byObject[object.id]?.rotation?.y);
    expect(held.states[`${object.id}\u0000anim-1`].status).toBe('paused');
    object.animations = [animation({ condition: { kind: 'comparison', propertyId: 'running', operator: 'eq', value: false } })];
    expect(stepSceneAnimations([object], good, 0.05).byObject[object.id]).toBeUndefined();
  });

  it('clamps extreme frame deltas, resolves animation conflicts by priority, and validates unsafe ranges', () => {
    const object = createSceneObject('motor', 1);
    object.animations = [animation({ id: 'slow', fixedValue: 60, priority: 1 }), animation({ id: 'fast', fixedValue: 120, priority: 2 })];
    const step = stepSceneAnimations([object], {}, 10);
    expect(step.states[`${object.id}\u0000fast`].angleRadians).toBeCloseTo(Math.PI * 0.2, 7);
    expect(step.byObject[object.id]?.rotation?.y).toBeCloseTo(Math.PI * 0.2, 7);
    expect(validateSceneAnimation(animation({ frequencyHz: 100 }))).toBe(false);
    expect(validateSceneAnimation(animation({ inputMinimum: 10, inputMaximum: 10 }))).toBe(false);
    expect(validateSceneAnimations([animation(), animation()])).toBe(false);
  });

  it('oscillates within configured bounds and restores by producing no output when disabled', () => {
    const object = createSceneObject('hydraulicCylinder', 1);
    object.animations = [animation({ type: 'oscillation', source: 'elapsed', unit: 'number', frequencyHz: 1, outputMinimum: -1, outputMaximum: 1 })];
    const frames = stepSceneAnimations([object], {}, 0.05);
    expect(frames.byObject[object.id]?.position?.y).toBeGreaterThan(0);
    object.animations[0].enabled = false;
    expect(stepSceneAnimations([object], {}, 0.05, frames.states).byObject[object.id]).toBeUndefined();
  });

  it('validates stable native targets and applies configured acceleration and deceleration', () => {
    const motor = createSceneObject('motor', 2);
    const rpm = animation({ target: 'native-part', targetId: 'shaft', axis: 'x', fixedValue: 1500, accelerationSeconds: 2, decelerationSeconds: 1 });
    motor.animations = [rpm];
    expect(stepSceneAnimations([motor], {}, 0.05).byTarget[motor.id]?.shaft.rotation?.x).toBeGreaterThan(0);
    const ramp: SceneAnimationRuntimeStates = {};
    let state = ramp;
    for (let frame = 0; frame < 20; frame += 1) {state = stepSceneAnimations([motor], {}, 0.05, state).states;}
    const velocityAtOneSecond = state[`${motor.id}\u0000anim-1`].smoothedValue;
    expect(velocityAtOneSecond).toBeCloseTo(Math.PI * 50, 4);
    motor.animations = [{ ...rpm, fixedValue: 0 }];
    for (let frame = 0; frame < 10; frame += 1) {state = stepSceneAnimations([motor], {}, 0.05, state).states;}
    expect(state[`${motor.id}\u0000anim-1`].smoothedValue).toBeCloseTo(0, 7);
    motor.animations = [animation({ target: 'native-part', targetId: 'not-a-shaft' })];
    expect(stepSceneAnimations([motor], {}, 0.05).errors).toBe(1);
    expect(validateSceneAnimation(animation({ accelerationSeconds: 61 }))).toBe(false);
  });

  it('interpolates bounded color stops and composes independent material effects', () => {
    const object = createSceneObject('motor', 4);
    object.animations = [
      animation({ id: 'paint', type: 'color', fixedValue: 75, inputMinimum: 0, inputMaximum: 100, colorStops: [{ value: 0, color: '#000000' }, { value: 50, color: '#ff0000' }, { value: 100, color: '#ffffff' }] }),
      animation({ id: 'glow', type: 'emission', emissiveColor: '#ffaa00', fixedValue: 50, inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 4 }),
      animation({ id: 'fade', type: 'opacity', fixedValue: 25, inputMinimum: 0, inputMaximum: 100, outputMinimum: 0, outputMaximum: 1 }),
    ];
    const frame = stepSceneAnimations([object], {}, 0.05);
    expect(frame.byObject[object.id]).toMatchObject({ color: '#ff8080', emissive: '#ffaa00', emissiveIntensity: 2, opacity: 0.25 });
  });

  it('resolves visual conflicts by priority and applies visibility only with a valid source', () => {
    const object = createSceneObject('motor', 5);
    object.operationalProperties = [{ id: 'running', name: 'Ligado', description: '', type: 'number', initialValue: 0, origin: 'simulation' }];
    object.animations = [
      animation({ id: 'low', type: 'color', fixedValue: 100, inputMinimum: 0, inputMaximum: 100, colorStops: [{ value: 0, color: '#000000' }, { value: 100, color: '#00ff00' }], priority: 1 }),
      animation({ id: 'high', type: 'color', fixedValue: 100, inputMinimum: 0, inputMaximum: 100, colorStops: [{ value: 0, color: '#000000' }, { value: 100, color: '#ff0000' }], priority: 2 }),
      animation({ id: 'visible', type: 'visibility', source: 'property', sourcePropertyId: 'running', fixedValue: 0, inputMinimum: 0, inputMaximum: 1, outputMinimum: 0, outputMaximum: 1 }),
    ];
    const frame = stepSceneAnimations([object], { [operationalPropertyRuntimeKey(object.id, 'running')]: { value: 1, status: 'valid', quality: 'good', timestamp: 't1', source: 'pi' } }, 0.05);
    expect(frame.byObject[object.id]?.color).toBe('#ff0000');
    expect(frame.byObject[object.id]?.visible).toBe(true);
    const invalid = { [operationalPropertyRuntimeKey(object.id, 'running')]: { value: 1, status: 'bad-quality' as const, quality: 'bad' as const, timestamp: 't1', source: 'pi' as const } };
    const badQuality = stepSceneAnimations([object], invalid, 0.05).byObject[object.id];
    expect(badQuality).toMatchObject({ color: '#ff0000' });
    expect(badQuality.visible).toBeUndefined();
  });

  it('validates bounded material animation configuration', () => {
    expect(validateSceneAnimation(animation({ type: 'color', inputMinimum: 0, inputMaximum: 100, colorStops: [{ value: 0, color: '#000000' }, { value: 100, color: '#ffffff' }] }))).toBe(true);
    expect(validateSceneAnimation(animation({ type: 'color', colorStops: [{ value: 100, color: '#ffffff' }, { value: 0, color: '#000000' }] }))).toBe(false);
    expect(validateSceneAnimation(animation({ type: 'emission', emissiveColor: 'red', outputMinimum: 0, outputMaximum: 2 }))).toBe(false);
    expect(validateSceneAnimation(animation({ type: 'opacity', outputMinimum: 0, outputMaximum: 1.1 }))).toBe(false);
    const missingTarget = createSceneObject('motor', 6);
    missingTarget.animations = [animation({ type: 'color', target: 'native-part', targetId: 'missing', colorStops: [{ value: 0, color: '#000000' }, { value: 100, color: '#ffffff' }] })];
    expect(stepSceneAnimations([missingTarget], {}, 0.05).errors).toBe(1);
  });
});
