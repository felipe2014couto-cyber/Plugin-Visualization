import { operationalPropertyRuntimeKey, type OperationalPropertyRuntimeState, type OperationalPropertyRuntimeStatus } from '../data/OperationalPropertyRuntime';
import type { SceneObjectDocument, ScenePipeRoute, Vector3Value } from '../scene/SceneDocument';
import { evaluateBehaviorCondition } from './BehaviorRules';
import { createScenePath, advancePathDistance, sampleScenePath, type ScenePath } from './ScenePath';
import type { SceneAnimationDefinition } from './SceneAnimations';

export const MAX_MOTION_ITEMS_PER_ANIMATION = 32;
export const MAX_MOTION_ITEMS_PER_SCENE = 256;
export interface SceneMotionState { distance: number; lastSpeed?: number; direction?: 1 | -1; status: 'active' | 'paused' | 'disabled' | 'indeterminate' | 'error'; reason?: string; }
export type SceneMotionStates = Record<string, SceneMotionState>;
export interface SceneMotionItem {
  key: string; objectId: string; animationId: string; type: 'transport' | 'flow'; index: number;
  position: Vector3Value; tangent: Vector3Value; size: number; color: string; opacity: number;
  productKind: NonNullable<SceneAnimationDefinition['productKind']>; routeId?: string;
  quality: OperationalPropertyRuntimeStatus | 'fixed' | 'simulated'; speed: number; direction: 1 | -1;
}
export interface SceneMotionFrame { items: SceneMotionItem[]; states: SceneMotionStates; activePaths: number; transportAnimations: number; flowAnimations: number; products: number; markers: number; invalid: number; limited: number; paused: number; }
const recordKey = (objectId: string, animationId: string) => `${objectId}\u0000${animationId}`;
const pathCache = new WeakMap<object, ScenePath | undefined>();
function getPath(key: object, points: readonly Vector3Value[], smooth: boolean): ScenePath | undefined {
  if (pathCache.has(key)) {return pathCache.get(key);}
  const path = createScenePath(points, smooth); pathCache.set(key, path); return path;
}
const mapSpeed = (animation: SceneAnimationDefinition, value: number) => {
  const min = animation.inputMinimum; const max = animation.inputMaximum;
  const clamped = Math.max(min, Math.min(max, Math.abs(value)));
  const ratio = (clamped - min) / (max - min);
  return Math.max(0, Math.min(100, animation.outputMinimum + ratio * (animation.outputMaximum - animation.outputMinimum)));
};
function rampSpeed(animation: SceneAnimationDefinition, target: number, previous: number, delta: number): number {
  const transition = target > previous ? animation.accelerationSeconds ?? 0 : animation.decelerationSeconds ?? 0;
  if (delta <= 0) {return transition > 0 ? previous : target;}
  if (transition <= 0) {return target;}
  const fullScale = Math.max(Math.abs(animation.outputMinimum), Math.abs(animation.outputMaximum), target, 0.0001);
  const maximumChange = fullScale * delta / transition;
  return Math.abs(target - previous) <= maximumChange ? target : previous + Math.sign(target - previous) * maximumChange;
}
const allowed = (status: OperationalPropertyRuntimeStatus, animation: SceneAnimationDefinition) => ['fixed', 'simulated', 'initial', 'valid'].includes(status) || (animation.allowStaleOrFallback && ['stale', 'fallback', 'uncertain', 'unknown-quality'].includes(status));

function animationInput(object: SceneObjectDocument, animation: SceneAnimationDefinition, values: OperationalPropertyRuntimeState, old: SceneMotionState): { value: number; quality: OperationalPropertyRuntimeStatus } | undefined {
  if (animation.source === 'fixed') {return { value: animation.fixedValue, quality: 'fixed' };}
  if (animation.source === 'elapsed') {return { value: old.distance, quality: 'simulated' };}
  const property = object.operationalProperties?.find((item) => item.id === animation.sourcePropertyId);
  if (!property) {return undefined;}
  const runtime = values[operationalPropertyRuntimeKey(object.id, property.id)];
  const quality = runtime?.status ?? (property.origin === 'simulation' ? 'simulated' : property.origin === 'fixed' ? 'fixed' : 'waiting');
  const value = runtime?.value ?? property.initialValue;
  return typeof value === 'number' && Number.isFinite(value) ? { value, quality } : undefined;
}

function defaultTransportPath(object: SceneObjectDocument): Vector3Value[] {
  if (object.type === 'beltConveyor') {return [{ x: -3.25, y: 0.98, z: 0 }, { x: 3.25, y: 0.98, z: 0 }];}
  return [{ x: -3.25, y: 1.05, z: 0 }, { x: 3.25, y: 1.05, z: 0 }];
}

function place(path: ScenePath, distance: number, direction: 1 | -1, repeat: boolean, animation: SceneAnimationDefinition, index: number) {
  const sample = sampleScenePath(path, distance - index * (animation.spacing ?? 1) * direction, direction, repeat);
  const lateral = animation.lateralOffset ?? 0;
  const baseTangent = { x: sample.tangent.x * direction, y: sample.tangent.y * direction, z: sample.tangent.z * direction };
  return {
    position: { x: sample.position.x - baseTangent.z * lateral, y: sample.position.y + (animation.heightOffset ?? 0), z: sample.position.z + baseTangent.x * lateral },
    tangent: sample.tangent,
  };
}

/** Transient, read-only transport and flow evaluation shared by editor and operational renderers. */
export function stepSceneMotions(objects: readonly SceneObjectDocument[], pipes: readonly ScenePipeRoute[], values: OperationalPropertyRuntimeState, deltaSeconds: number, previous: SceneMotionStates = {}): SceneMotionFrame {
  const delta = Number.isFinite(deltaSeconds) ? Math.max(0, Math.min(0.05, deltaSeconds)) : 0;
  const pipeById = new Map((pipes ?? []).map((route) => [route.id, route]));
  const paths = new Map<string, ScenePath | undefined>();
  const items: SceneMotionItem[] = []; const states: SceneMotionStates = {};
  let activePaths = 0; let transportAnimations = 0; let flowAnimations = 0; let invalid = 0; let limited = 0; let paused = 0;
  for (const object of objects) {
    for (const animation of object.animations ?? []) {
      if (!animation.enabled || (animation.type !== 'transport' && animation.type !== 'flow')) {continue;}
      if (animation.type === 'transport' && !['conveyor', 'beltConveyor'].includes(object.type)) {invalid += 1; continue;}
      const key = recordKey(object.id, animation.id); const old = previous[key] ?? { distance: 0, status: 'disabled' as const };
      const route = animation.type === 'flow' ? pipeById.get(animation.routeId ?? '') : undefined;
      if (animation.type === 'flow' && !route) {states[key] = { ...old, status: 'error', reason: 'Rota de tubulação ausente' }; invalid += 1; continue;}
      if (animation.type === 'flow' && route?.flowVisible === false) {states[key] = { ...old, status: 'disabled', reason: 'Fluxo desabilitado na rota' }; paused += 1; continue;}
      const pathKey = animation.type === 'flow' ? `pipe:${route!.id}` : `object:${object.id}:${animation.id}`;
      let path = paths.get(pathKey);
      if (!paths.has(pathKey)) {path = animation.type === 'flow' ? getPath(route!, route!.points, true) : getPath(animation, animation.pathPoints ?? defaultTransportPath(object), false); paths.set(pathKey, path);}
      if (!path) {states[key] = { ...old, status: 'error', reason: 'Trajeto inválido ou degenerado' }; invalid += 1; continue;}
      if (animation.condition) {
        const result = evaluateBehaviorCondition(object, animation.condition, values, Boolean(animation.allowStaleOrFallback));
        if (result !== 'true') {
          states[key] = { ...old, status: result === 'indeterminate' ? 'indeterminate' : 'paused', reason: result === 'indeterminate' ? 'Condição sem dados válidos' : 'Condição falsa' };
          if (animation.qualityPolicy !== 'restore' && old.lastSpeed !== undefined) {
            const count = Math.min(MAX_MOTION_ITEMS_PER_ANIMATION, Math.floor(animation.quantity ?? 5));
            const direction = old.direction ?? animation.direction;
            for (let index = 0; index < count && items.length < MAX_MOTION_ITEMS_PER_SCENE; index += 1) {
              const location = place(path, old.distance, direction, animation.repeat !== false, animation, index);
            items.push({ key: `${key}:${index}`, objectId: object.id, animationId: animation.id, type: animation.type, index, ...location, size: animation.visualSize ?? 0.3, color: animation.motionColor ?? (animation.type === 'flow' ? route?.color ?? '#39c5cf' : object.color), opacity: animation.motionOpacity ?? route?.opacity ?? 1, productKind: animation.productKind ?? (animation.type === 'flow' ? 'marker' : 'box'), ...(route ? { routeId: route.id } : {}), quality: result === 'indeterminate' ? 'unknown-quality' : 'valid', speed: old.lastSpeed, direction });
            }
          }
          paused += 1; continue;
        }
      }
      const input = animationInput(object, animation, values, old);
      if (!input || !allowed(input.quality, animation)) {
        const quality = input?.quality ?? 'unknown-quality';
        const held = old.lastSpeed;
        states[key] = { ...old, status: animation.qualityPolicy === 'restore' ? 'disabled' : 'paused', reason: `Dado indisponível (${quality})` };
        if ((animation.qualityPolicy === 'hold' || animation.qualityPolicy === 'suspend') && held !== undefined) {
          const heldDirection = old.direction ?? animation.direction;
          const heldDistance = animation.qualityPolicy === 'hold' ? advancePathDistance(old.distance, held * heldDirection, delta, path.length, animation.repeat !== false) : old.distance;
          states[key] = { ...states[key], distance: heldDistance };
          const count = Math.min(MAX_MOTION_ITEMS_PER_ANIMATION, Math.floor(animation.quantity ?? 5));
          for (let index = 0; index < count && items.length < MAX_MOTION_ITEMS_PER_SCENE; index += 1) {
            const location = place(path, heldDistance, heldDirection, animation.repeat !== false, animation, index);
            items.push({ key: `${key}:${index}`, objectId: object.id, animationId: animation.id, type: animation.type, index, ...location, size: animation.visualSize ?? 0.3, color: animation.motionColor ?? (animation.type === 'flow' ? route?.color ?? '#39c5cf' : object.color), opacity: animation.motionOpacity ?? route?.opacity ?? 1, productKind: animation.productKind ?? (animation.type === 'flow' ? 'marker' : 'box'), ...(route ? { routeId: route.id } : {}), quality, speed: held, direction: heldDirection });
          }
        }
        paused += 1; continue;
      }
      const targetSpeed = animation.source === 'fixed' ? Math.min(100, Math.abs(input.value)) : mapSpeed(animation, input.value);
      const speed = rampSpeed(animation, targetSpeed, old.lastSpeed ?? 0, delta);
      const direction: 1 | -1 = (animation.direction * (input.value < 0 ? -1 : 1)) as 1 | -1;
      const initialDistance = old.status === 'disabled' && old.lastSpeed === undefined && direction === -1 ? path.length : old.distance;
      const distance = advancePathDistance(initialDistance, speed * direction, delta, path.length, animation.repeat !== false);
      states[key] = { distance, lastSpeed: speed, direction, status: delta > 0 ? 'active' : 'paused' };
      const count = Math.min(MAX_MOTION_ITEMS_PER_ANIMATION, Math.floor(animation.quantity ?? 5));
      if ((animation.quantity ?? 5) > count) {limited += 1;}
      const remaining = MAX_MOTION_ITEMS_PER_SCENE - items.length;
      if (count > remaining) {limited += 1;}
      for (let index = 0; index < Math.min(count, remaining); index += 1) {
        const progress = distance - index * (animation.spacing ?? 1) * direction;
        if (animation.repeat === false && (progress < 0 || progress > path.length)) {continue;}
        const location = place(path, distance, direction, animation.repeat !== false, animation, index);
        items.push({ key: `${key}:${index}`, objectId: object.id, animationId: animation.id, type: animation.type, index, ...location, size: animation.visualSize ?? 0.3, color: animation.motionColor ?? (animation.type === 'flow' ? route?.color ?? '#39c5cf' : object.color), opacity: animation.motionOpacity ?? route?.opacity ?? 1, productKind: animation.productKind ?? (animation.type === 'flow' ? 'marker' : 'box'), ...(route ? { routeId: route.id } : {}), quality: input.quality, speed, direction });
      }
      activePaths += 1;
      if (animation.type === 'transport') {transportAnimations += 1;} else {flowAnimations += 1;}
    }
  }
  return { items, states, activePaths, transportAnimations, flowAnimations, products: items.filter((item) => item.type === 'transport').length, markers: items.filter((item) => item.type === 'flow').length, invalid, limited, paused };
}
