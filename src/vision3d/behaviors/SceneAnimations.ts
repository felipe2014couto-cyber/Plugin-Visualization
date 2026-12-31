import type { SceneObjectDocument, Vector3Value } from '../scene/SceneDocument';
import { operationalPropertyRuntimeKey, type OperationalPropertyRuntimeState, type OperationalPropertyRuntimeStatus } from '../data/OperationalPropertyRuntime';
import { behaviorConditionPropertyIds, evaluateBehaviorCondition, validateBehaviorCondition, type BehaviorCondition } from './BehaviorRules';
import { EQUIPMENT_ANIMATION_SUBPARTS } from '../equipment/EquipmentRegistry';

export type SceneAnimationType = 'continuous-rotation' | 'angular' | 'translation' | 'oscillation' | 'scale' | 'color' | 'emission' | 'opacity' | 'visibility' | 'transport' | 'flow';
export type SceneAnimationTarget = 'equipment' | 'subpart' | 'native-part';
export type SceneAnimationSource = 'fixed' | 'property' | 'elapsed';
export type SceneAnimationUnit = 'rpm' | 'degrees-per-second' | 'radians-per-second' | 'meters-per-second' | 'degrees' | 'radians' | 'percent' | 'number';
export type SceneAnimationQualityPolicy = 'suspend' | 'hold' | 'restore';

export interface SceneAnimationDefinition {
  id: string;
  name: string;
  enabled: boolean;
  type: SceneAnimationType;
  target: SceneAnimationTarget;
  targetId?: string;
  axis: 'x' | 'y' | 'z';
  source: SceneAnimationSource;
  sourcePropertyId?: string;
  fixedValue: number;
  unit: SceneAnimationUnit;
  inputMinimum: number;
  inputMaximum: number;
  outputMinimum: number;
  outputMaximum: number;
  direction: 1 | -1;
  frequencyHz: number;
  smoothingSeconds: number;
  /** Full-scale ramp duration in seconds; zero means immediate response. */
  accelerationSeconds?: number;
  decelerationSeconds?: number;
  /** Rolling radius and visual multiplier when a linear speed is converted to angular speed. */
  rollerRadiusMeters?: number;
  visualSpeedFactor?: number;
  /** Persisted gradient knots in source-value units; used by color animations. */
  colorStops?: Array<{ value: number; color: string }>;
  /** Emissive hue for intensity animations. */
  emissiveColor?: string;
  /** Bounded local path for conveyor transport; omitted uses the native conveyor surface. */
  pathPoints?: Vector3Value[];
  /** Existing persisted pipe route used by visual flow markers. */
  routeId?: string;
  productKind?: 'box' | 'metal-block' | 'plate' | 'coil' | 'cylinder' | 'marker' | 'arrow';
  quantity?: number;
  spacing?: number;
  visualSize?: number;
  heightOffset?: number;
  lateralOffset?: number;
  repeat?: boolean;
  motionColor?: string;
  motionOpacity?: number;
  priority: number;
  qualityPolicy: SceneAnimationQualityPolicy;
  condition?: BehaviorCondition;
  allowStaleOrFallback?: boolean;
}

export interface SceneAnimationRuntimeState {
  elapsedSeconds: number;
  angleRadians: number;
  smoothedValue?: number;
  lastValidValue?: number;
  status: 'active' | 'paused' | 'disabled' | 'indeterminate' | 'error';
  reason?: string;
}
export type SceneAnimationRuntimeStates = Record<string, SceneAnimationRuntimeState>;
export interface SceneAnimationVisualPatch {
  color?: string;
  emissive?: string;
  emissiveIntensity?: number;
  opacity?: number;
  visible?: boolean;
}
export type SceneAnimationTargetPatch = Partial<Record<'rotation' | 'position' | 'scale', Vector3Value>> & SceneAnimationVisualPatch;
export interface SceneAnimationFrame {
  byObject: Record<string, SceneAnimationTargetPatch>;
  byTarget: Record<string, Record<string, SceneAnimationTargetPatch>>;
  states: SceneAnimationRuntimeStates;
  active: number;
  paused: number;
  disabled: number;
  indeterminate: number;
  errors: number;
}

const ANIMATION_TYPES: SceneAnimationType[] = ['continuous-rotation', 'angular', 'translation', 'oscillation', 'scale', 'color', 'emission', 'opacity', 'visibility', 'transport', 'flow'];
const UNITS: SceneAnimationUnit[] = ['rpm', 'degrees-per-second', 'radians-per-second', 'meters-per-second', 'degrees', 'radians', 'percent', 'number'];
const POLICIES: SceneAnimationQualityPolicy[] = ['suspend', 'hold', 'restore'];
const validatedAnimationArrays = new WeakMap<object, { type: SceneObjectDocument['type']; properties: SceneObjectDocument['operationalProperties']; customModel: SceneObjectDocument['customModel']; valid: boolean }>();
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function validateColorStops(value: unknown, inputMinimum: number, inputMaximum: number): boolean {
  if (!Array.isArray(value) || value.length < 2 || value.length > 8) {return false;}
  let previous = -Infinity;
  for (const stop of value) {
    if (!record(stop) || !finite(stop.value) || stop.value < inputMinimum || stop.value > inputMaximum
      || stop.value <= previous || typeof stop.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(stop.color)) {return false;}
    previous = stop.value;
  }
  return true;
}

export function validateSceneAnimation(value: unknown): value is SceneAnimationDefinition {
  if (!record(value) || typeof value.id !== 'string' || value.id.length < 1 || value.id.length > 100
    || typeof value.name !== 'string' || value.name.length < 1 || value.name.length > 120
    || typeof value.enabled !== 'boolean' || !ANIMATION_TYPES.includes(value.type as SceneAnimationType)
    || !['equipment', 'subpart', 'native-part'].includes(String(value.target))
    || (value.target !== 'equipment' && (typeof value.targetId !== 'string' || value.targetId.length > 100))
    || !['x', 'y', 'z'].includes(String(value.axis)) || !['fixed', 'property', 'elapsed'].includes(String(value.source))
    || (value.source === 'property' && (typeof value.sourcePropertyId !== 'string' || value.sourcePropertyId.length > 100))
    || !finite(value.fixedValue) || !UNITS.includes(value.unit as SceneAnimationUnit)
    || !finite(value.inputMinimum) || !finite(value.inputMaximum) || value.inputMinimum >= value.inputMaximum
    || !finite(value.outputMinimum) || !finite(value.outputMaximum) || Math.abs(value.outputMinimum) > 10_000 || Math.abs(value.outputMaximum) > 10_000
    || (value.direction !== 1 && value.direction !== -1) || !finite(value.frequencyHz) || value.frequencyHz < 0 || value.frequencyHz > 10
    || !finite(value.smoothingSeconds) || value.smoothingSeconds < 0 || value.smoothingSeconds > 30
    || (value.accelerationSeconds !== undefined && (!finite(value.accelerationSeconds) || value.accelerationSeconds < 0 || value.accelerationSeconds > 60))
    || (value.decelerationSeconds !== undefined && (!finite(value.decelerationSeconds) || value.decelerationSeconds < 0 || value.decelerationSeconds > 60))
    || (value.rollerRadiusMeters !== undefined && (!finite(value.rollerRadiusMeters) || value.rollerRadiusMeters < 0.005 || value.rollerRadiusMeters > 10))
    || (value.visualSpeedFactor !== undefined && (!finite(value.visualSpeedFactor) || value.visualSpeedFactor < 0 || value.visualSpeedFactor > 10))
    || (value.type === 'continuous-rotation' && value.unit === 'meters-per-second' && (!finite(value.rollerRadiusMeters) || value.rollerRadiusMeters <= 0 || !finite(value.visualSpeedFactor ?? 1)))
    || !finite(value.priority) || Math.abs(value.priority) > 1_000_000 || !POLICIES.includes(value.qualityPolicy as SceneAnimationQualityPolicy)) {return false;}
  if (value.type === 'scale' && (value.outputMinimum <= 0 || value.outputMaximum <= 0)) {return false;}
  if (value.type === 'opacity' && (value.outputMinimum < 0 || value.outputMaximum > 1)) {return false;}
  if (value.type === 'emission' && (value.outputMinimum < 0 || value.outputMaximum > 10)) {return false;}
  if (value.type === 'color' && !validateColorStops(value.colorStops, value.inputMinimum, value.inputMaximum)) {return false;}
  if (value.type === 'emission' && (typeof value.emissiveColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.emissiveColor))) {return false;}
  if (value.type === 'transport' || value.type === 'flow') {
    if (value.target !== 'equipment'
      || value.source === 'elapsed'
      || (value.type === 'flow' && (typeof value.routeId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.routeId)))
      || (value.type === 'transport' && value.routeId !== undefined)
      || (value.pathPoints !== undefined && (!Array.isArray(value.pathPoints) || value.pathPoints.length < 2 || value.pathPoints.length > 100
        || !value.pathPoints.every((point) => record(point) && finite(point.x) && finite(point.y) && finite(point.z))))
      || !['box', 'metal-block', 'plate', 'coil', 'cylinder', 'marker', 'arrow'].includes(String(value.productKind ?? (value.type === 'flow' ? 'marker' : 'box')))
      || !finite(value.quantity ?? 5) || Number(value.quantity ?? 5) < 1 || Number(value.quantity ?? 5) > 32
      || !finite(value.spacing ?? 1) || Number(value.spacing ?? 1) < 0.05 || Number(value.spacing ?? 1) > 100
      || !finite(value.visualSize ?? 0.3) || Number(value.visualSize ?? 0.3) < 0.05 || Number(value.visualSize ?? 0.3) > 5
      || !finite(value.heightOffset ?? 0) || Math.abs(Number(value.heightOffset ?? 0)) > 10
      || !finite(value.lateralOffset ?? 0) || Math.abs(Number(value.lateralOffset ?? 0)) > 10
      || (value.repeat !== undefined && typeof value.repeat !== 'boolean')
      || (value.motionColor !== undefined && (typeof value.motionColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.motionColor)))
      || !finite(value.motionOpacity ?? 1) || Number(value.motionOpacity ?? 1) < 0 || Number(value.motionOpacity ?? 1) > 1) {return false;}
  }
  if (value.condition !== undefined && !validateBehaviorCondition(value.condition)) {return false;}
  return true;
}

export function validateSceneAnimations(value: unknown): value is SceneAnimationDefinition[] {
  return Array.isArray(value) && value.length <= 64 && value.every(validateSceneAnimation)
    && new Set(value.map((item) => (item as SceneAnimationDefinition).id)).size === value.length;
}

export function sceneAnimationReferencesAreValid(animations: readonly SceneAnimationDefinition[], object: Pick<SceneObjectDocument, 'type' | 'operationalProperties' | 'customModel'>): boolean {
  const propertyIds = new Set((object.operationalProperties ?? []).map((property) => property.id));
  const nodeIds = new Set(object.customModel?.nodes.map((node) => node.id) ?? []);
  const nativeParts = EQUIPMENT_ANIMATION_SUBPARTS[object.type] ?? [];
  return animations.every((animation) => (!animation.sourcePropertyId || propertyIds.has(animation.sourcePropertyId))
    && (animation.type !== 'transport' || ['conveyor', 'beltConveyor'].includes(object.type))
    && (!animation.condition || behaviorConditionPropertyIds(animation.condition).every((id) => propertyIds.has(id)))
    && (animation.target !== 'subpart' || nodeIds.has(animation.targetId ?? ''))
    && (animation.target !== 'native-part' || nativeParts.some((part) => part.id === animation.targetId
      && (['color', 'emission', 'opacity', 'visibility', 'transport', 'flow'].includes(animation.type)
        || (part.axis === animation.axis
          && (part.capability === 'rotation' ? ['continuous-rotation', 'angular'].includes(animation.type)
            : part.capability === 'translation' ? ['translation', 'oscillation'].includes(animation.type) : animation.type === 'scale'))))));
}

const usableStatus = (status: OperationalPropertyRuntimeStatus, allowStale: boolean): boolean => ['fixed', 'simulated', 'initial', 'valid'].includes(status) || (allowStale && ['stale', 'fallback', 'uncertain', 'unknown-quality'].includes(status));
const mapRange = (value: number, inputMinimum: number, inputMaximum: number, outputMinimum: number, outputMaximum: number): number => outputMinimum + (value - inputMinimum) / (inputMaximum - inputMinimum) * (outputMaximum - outputMinimum);
const wrapAngle = (value: number): number => ((value + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;

function baseTransform(object: SceneObjectDocument, animation: SceneAnimationDefinition): Vector3Value {
  if (animation.target === 'native-part') {return animation.type === 'scale' ? { x: 1, y: 1, z: 1 } : { x: 0, y: 0, z: 0 };}
  const node = animation.target === 'subpart' ? object.customModel?.nodes.find((item) => item.id === animation.targetId) : undefined;
  const base = animation.target === 'equipment' ? object[animation.type === 'angular' || animation.type === 'continuous-rotation' ? 'rotation' : animation.type === 'translation' || animation.type === 'oscillation' ? 'position' : 'scale'] : node?.[animation.type === 'angular' || animation.type === 'continuous-rotation' ? 'rotation' : animation.type === 'translation' || animation.type === 'oscillation' ? 'position' : 'scale'];
  const pivot = animation.target === 'subpart' && (animation.type === 'translation' || animation.type === 'oscillation') ? node?.pivot : undefined;
  return { x: (base?.x ?? 0) + (pivot?.x ?? 0), y: (base?.y ?? 0) + (pivot?.y ?? 0), z: (base?.z ?? 0) + (pivot?.z ?? 0) };
}

function runtimeInput(object: SceneObjectDocument, animation: SceneAnimationDefinition, values: OperationalPropertyRuntimeState, state: SceneAnimationRuntimeState): { value: number; status: OperationalPropertyRuntimeStatus } | undefined {
  if (animation.source === 'elapsed') {return { value: state.elapsedSeconds, status: 'simulated' };}
  if (animation.source === 'fixed') {return { value: animation.fixedValue, status: 'fixed' };}
  const property = object.operationalProperties?.find((item) => item.id === animation.sourcePropertyId);
  if (!property) {return undefined;}
  const current = values[operationalPropertyRuntimeKey(object.id, property.id)];
  const initialStatus: OperationalPropertyRuntimeStatus = property.origin === 'simulation' ? 'simulated' : property.origin === 'fixed' ? 'fixed' : 'waiting';
  const value = current?.value ?? property.initialValue;
  const status = current?.status ?? initialStatus;
  if (typeof value !== 'number' || !Number.isFinite(value)) {return undefined;}
  return { value, status };
}

function outputValue(animation: SceneAnimationDefinition, input: number): number {
  if (animation.type === 'continuous-rotation') {
    const limited = Math.min(animation.inputMaximum, Math.max(animation.inputMinimum, input));
    if (animation.unit === 'rpm') {return limited * Math.PI * 2 / 60;}
    if (animation.unit === 'degrees-per-second') {return limited * Math.PI / 180;}
    if (animation.unit === 'meters-per-second') {return limited / (animation.rollerRadiusMeters ?? 0.15) * (animation.visualSpeedFactor ?? 1);}
    return limited;
  }
  const clamped = Math.min(animation.inputMaximum, Math.max(animation.inputMinimum, input));
  const normalized = (clamped - animation.inputMinimum) / (animation.inputMaximum - animation.inputMinimum);
  if (animation.type === 'oscillation') {
    const wave = (Math.sin(normalized * Math.PI * 2) + 1) / 2;
    return animation.outputMinimum + wave * (animation.outputMaximum - animation.outputMinimum);
  }
  if (animation.type === 'angular' && animation.unit === 'degrees') {return mapRange(clamped, animation.inputMinimum, animation.inputMaximum, animation.outputMinimum * Math.PI / 180, animation.outputMaximum * Math.PI / 180);}
  if (animation.type === 'angular' && animation.unit === 'percent') {return mapRange(clamped, animation.inputMinimum, animation.inputMaximum, animation.outputMinimum, animation.outputMaximum) * Math.PI / 180;}
  if (animation.type === 'angular' && animation.unit === 'radians') {return mapRange(clamped, animation.inputMinimum, animation.inputMaximum, animation.outputMinimum, animation.outputMaximum);}
  return mapRange(clamped, animation.inputMinimum, animation.inputMaximum, animation.outputMinimum, animation.outputMaximum);
}

function hexChannels(color: string): [number, number, number] {
  return [1, 3, 5].map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16)) as [number, number, number];
}

function colorAt(animation: SceneAnimationDefinition, input: number): string {
  const stops = animation.colorStops ?? [];
  const first = stops[0]; const last = stops[stops.length - 1];
  if (!first || !last) {return '#ffffff';}
  const value = Math.min(last.value, Math.max(first.value, input));
  let left = first; let right = last;
  for (let index = 1; index < stops.length; index += 1) {
    if (value <= stops[index].value) {left = stops[index - 1]; right = stops[index]; break;}
  }
  const amount = right.value === left.value ? 0 : (value - left.value) / (right.value - left.value);
  const a = hexChannels(left.color); const b = hexChannels(right.color);
  return `#${a.map((channel, index) => Math.round(channel + (b[index] - channel) * amount).toString(16).padStart(2, '0')).join('')}`;
}

function visualPatch(animation: SceneAnimationDefinition, value: number): SceneAnimationVisualPatch {
  if (animation.type === 'color') {return { color: colorAt(animation, value) };}
  if (animation.type === 'emission') {return { emissive: animation.emissiveColor ?? '#ffffff', emissiveIntensity: Math.max(0, Math.min(10, value)) };}
  if (animation.type === 'opacity') {return { opacity: Math.max(0, Math.min(1, value)) };}
  if (animation.type === 'visibility') {return { visible: value >= 0.5 };}
  return {};
}

function visualAttribute(type: SceneAnimationType): 'color' | 'emission' | 'opacity' | 'visibility' | undefined {
  return ['color', 'emission', 'opacity', 'visibility'].includes(type) ? type as 'color' | 'emission' | 'opacity' | 'visibility' : undefined;
}

export function stepSceneAnimations(objects: readonly SceneObjectDocument[], values: OperationalPropertyRuntimeState, deltaSeconds: number, previous: SceneAnimationRuntimeStates = {}): SceneAnimationFrame {
  const delta = Number.isFinite(deltaSeconds) ? Math.min(0.05, Math.max(0, deltaSeconds)) : 0;
  const states: SceneAnimationRuntimeStates = {};
  const candidates: Array<{ object: SceneObjectDocument; animation: SceneAnimationDefinition; attribute: 'rotation' | 'position' | 'scale'; value: number; state: SceneAnimationRuntimeState }> = [];
  const visualCandidates: Array<{ object: SceneObjectDocument; animation: SceneAnimationDefinition; attribute: 'color' | 'emission' | 'opacity' | 'visibility'; value: number; state: SceneAnimationRuntimeState }> = [];
  let active = 0; let paused = 0; let disabled = 0; let indeterminate = 0; let errors = 0;
  for (const object of objects) {
    const animations = object.animations ?? [];
    if (!Array.isArray(animations)) {errors += 1; continue;}
    if (object.animations) {
      const cached = validatedAnimationArrays.get(animations);
      if (!cached || cached.type !== object.type || cached.properties !== object.operationalProperties || cached.customModel !== object.customModel) {
        const valid = validateSceneAnimations(animations) && sceneAnimationReferencesAreValid(animations, object);
        validatedAnimationArrays.set(animations, { type: object.type, properties: object.operationalProperties, customModel: object.customModel, valid });
        if (!valid) {errors += 1; continue;}
      } else if (!cached.valid) {errors += 1; continue;}
    }
    for (const animation of animations) {
      const key = `${object.id}\u0000${animation.id}`;
      const old = previous[key] ?? { elapsedSeconds: 0, angleRadians: 0, status: 'disabled' as const };
      if (!animation.enabled) {states[key] = { ...old, status: 'disabled' }; disabled += 1; continue;}
      if (animation.condition) {
        const truth = evaluateBehaviorCondition(object, animation.condition, values, Boolean(animation.allowStaleOrFallback));
        if (truth !== 'true') {states[key] = { ...old, status: truth === 'indeterminate' ? 'indeterminate' : 'paused', reason: truth === 'indeterminate' ? 'Condição sem dados válidos' : 'Condição falsa' }; if (truth === 'indeterminate') {indeterminate += 1;} else {paused += 1;} continue;}
      }
      const input = runtimeInput(object, animation, values, { ...old, elapsedSeconds: old.elapsedSeconds + delta });
      if (!input || !usableStatus(input.status, Boolean(animation.allowStaleOrFallback))) {
        const status = input ? input.status : 'unknown-quality';
        if ((animation.qualityPolicy === 'hold' || animation.qualityPolicy === 'suspend') && old.lastValidValue !== undefined) {
          states[key] = { ...old, status: 'paused', reason: `Mantendo último valor (${status})` };
          const visual = visualAttribute(animation.type);
          if (visual) {visualCandidates.push({ object, animation, attribute: visual, value: old.lastValidValue, state: states[key] });}
          else {candidates.push({ object, animation, attribute: animation.type === 'continuous-rotation' || animation.type === 'angular' ? 'rotation' : animation.type === 'translation' || animation.type === 'oscillation' ? 'position' : 'scale', value: animation.type === 'continuous-rotation' ? old.angleRadians : old.lastValidValue, state: states[key] });}
          paused += 1;
        } else {states[key] = { ...old, status: animation.qualityPolicy === 'restore' ? 'disabled' : 'paused', reason: `Dado indisponível (${status})` }; if (animation.qualityPolicy === 'restore') {disabled += 1;} else {paused += 1;}}
        continue;
      }
      if (animation.type === 'transport' || animation.type === 'flow') {
        const elapsedSeconds = old.elapsedSeconds + delta;
        const smoothedValue = old.smoothedValue === undefined || animation.smoothingSeconds === 0 ? input.value : old.smoothedValue + (input.value - old.smoothedValue) * (1 - Math.exp(-delta / animation.smoothingSeconds));
        states[key] = { elapsedSeconds, angleRadians: old.angleRadians, smoothedValue, lastValidValue: smoothedValue, status: delta > 0 ? 'active' : 'paused' };
        if (delta > 0) {active += 1;} else {paused += 1;}
        continue;
      }
      if (animation.qualityPolicy === 'suspend' && !usableStatus(input.status, Boolean(animation.allowStaleOrFallback))) {states[key] = { ...old, status: 'paused', reason: `Dado indisponível (${input.status})` }; paused += 1; continue;}
      let currentValue = outputValue(animation, input.value);
      const elapsedSeconds = old.elapsedSeconds + delta;
      const visual = visualAttribute(animation.type);
      if (visual) {
        const inputValue = animation.type === 'color' ? input.value : currentValue;
        const smoothedValue = old.smoothedValue === undefined || animation.smoothingSeconds === 0 ? inputValue : old.smoothedValue + (inputValue - old.smoothedValue) * (1 - Math.exp(-delta / animation.smoothingSeconds));
        states[key] = { elapsedSeconds, angleRadians: old.angleRadians, smoothedValue, lastValidValue: smoothedValue, status: delta > 0 ? 'active' : 'paused' };
        visualCandidates.push({ object, animation, attribute: visual, value: smoothedValue, state: states[key] });
        if (delta > 0) {active += 1;} else {paused += 1;}
        continue;
      }
      if (animation.type === 'oscillation') {
        const phase = elapsedSeconds * animation.frequencyHz * Math.PI * 2;
        currentValue = (animation.outputMinimum + animation.outputMaximum) / 2 + Math.sin(phase) * (animation.outputMaximum - animation.outputMinimum) / 2;
      }
      if (animation.type === 'continuous-rotation') {
        const targetVelocity = currentValue * animation.direction;
        const priorVelocity = old.smoothedValue ?? 0;
        const transitionSeconds = Math.abs(targetVelocity) > Math.abs(priorVelocity) ? animation.accelerationSeconds ?? 0 : animation.decelerationSeconds ?? 0;
        const maxVelocity = Math.max(0.0001, Math.abs(outputValue(animation, animation.inputMinimum)), Math.abs(outputValue(animation, animation.inputMaximum)));
        const maxVelocityStep = transitionSeconds > 0 ? maxVelocity * delta / transitionSeconds : Infinity;
        const velocity = Math.abs(targetVelocity - priorVelocity) <= maxVelocityStep ? targetVelocity : priorVelocity + Math.sign(targetVelocity - priorVelocity) * maxVelocityStep;
        const angleRadians = wrapAngle(old.angleRadians + velocity * delta);
        states[key] = { elapsedSeconds, angleRadians, smoothedValue: velocity, lastValidValue: angleRadians, status: delta > 0 ? 'active' : 'paused' };
        candidates.push({ object, animation, attribute: 'rotation', value: angleRadians, state: states[key] });
        if (delta > 0) {active += 1;} else {paused += 1;}
        continue;
      }
      currentValue = animation.type === 'scale' && animation.direction === -1
        ? animation.outputMinimum + animation.outputMaximum - currentValue
        : currentValue * animation.direction;
      const smoothedValue = old.smoothedValue === undefined || animation.smoothingSeconds === 0 ? currentValue : old.smoothedValue + (currentValue - old.smoothedValue) * (1 - Math.exp(-delta / animation.smoothingSeconds));
      const attribute = animation.type === 'angular' ? 'rotation' : animation.type === 'translation' || animation.type === 'oscillation' ? 'position' : 'scale';
      states[key] = { elapsedSeconds, angleRadians: old.angleRadians, smoothedValue, lastValidValue: smoothedValue, status: delta > 0 ? 'active' : 'paused' };
      candidates.push({ object, animation, attribute, value: smoothedValue, state: states[key] });
      if (delta > 0) {active += 1;} else {paused += 1;}
    }
  }
  candidates.sort((a, b) => b.animation.priority - a.animation.priority || (a.animation.id < b.animation.id ? -1 : a.animation.id > b.animation.id ? 1 : 0));
  const byObject: SceneAnimationFrame['byObject'] = {};
  const byTarget: SceneAnimationFrame['byTarget'] = {};
  const claimed = new Set<string>();
  const patchTarget = (objectId: string, animation: SceneAnimationDefinition): SceneAnimationTargetPatch => {
    if (animation.target === 'equipment') {return byObject[objectId] ?? (byObject[objectId] = {});}
    const targets = byTarget[objectId] ?? (byTarget[objectId] = {});
    return targets[animation.targetId!] ?? (targets[animation.targetId!] = {});
  };
  visualCandidates.sort((a, b) => b.animation.priority - a.animation.priority || (a.animation.id < b.animation.id ? -1 : a.animation.id > b.animation.id ? 1 : 0));
  for (const candidate of visualCandidates) {
    const target = candidate.animation.target === 'equipment' ? candidate.object.id : `${candidate.object.id}\u0000${candidate.animation.targetId}`;
    const claimKey = `${target}\u0000${candidate.attribute}`;
    if (claimed.has(claimKey)) {continue;}
    claimed.add(claimKey);
    Object.assign(patchTarget(candidate.object.id, candidate.animation), visualPatch(candidate.animation, candidate.value));
  }
  for (const candidate of candidates) {
    const { object, animation, attribute, value } = candidate;
    const target = animation.target === 'equipment' ? object.id : `${object.id}\u0000${animation.targetId}`;
    const claimKey = `${target}\u0000${attribute}\u0000${animation.axis}`;
    if (claimed.has(claimKey)) {continue;}
    claimed.add(claimKey);
    const transform = baseTransform(object, animation);
    transform[animation.axis] = attribute === 'scale' ? transform[animation.axis] * value : transform[animation.axis] + value;
    if (attribute === 'scale') {transform[animation.axis] = Math.max(0.05, Math.min(100, transform[animation.axis]));}
    if (animation.target === 'equipment') {byObject[object.id] = { ...(byObject[object.id] ?? {}), [attribute]: { ...(byObject[object.id]?.[attribute] ?? baseTransform(object, animation)), [animation.axis]: transform[animation.axis] } };}
    else {const targets = byTarget[object.id] ?? {}; const patch = targets[animation.targetId!] ?? {}; targets[animation.targetId!] = { ...patch, [attribute]: { ...(patch[attribute] ?? baseTransform(object, animation)), [animation.axis]: transform[animation.axis] } }; byTarget[object.id] = targets;}
  }
  return { byObject, byTarget, states, active, paused, disabled, indeterminate, errors };
}
