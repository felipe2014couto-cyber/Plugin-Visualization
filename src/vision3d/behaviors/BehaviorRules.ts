import type { OperationalPropertyDocument, OperationalPropertyValue, SceneObjectDocument, Vector3Value } from '../scene/SceneDocument';
import { operationalPropertyRuntimeKey, type OperationalPropertyRuntimeState, type OperationalPropertyRuntimeStatus } from '../data/OperationalPropertyRuntime';

export type BehaviorTruth = 'true' | 'false' | 'indeterminate';
export type BehaviorOperator = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'between' | 'outside' | 'contains' | 'startsWith' | 'endsWith' | 'in' | 'magnitudeGt' | 'magnitudeGte' | 'magnitudeLt' | 'magnitudeLte';
export type BehaviorCondition =
  | { kind: 'comparison'; propertyId: string; operator: BehaviorOperator; value: string | number | boolean; upper?: number; axis?: 'x' | 'y' | 'z'; values?: Array<string | number | boolean> }
  | { kind: 'quality'; propertyId: string; status: OperationalPropertyRuntimeStatus }
  | { kind: 'and' | 'or'; conditions: BehaviorCondition[] }
  | { kind: 'not'; condition: BehaviorCondition };
export type BehaviorAttribute = 'color' | 'emissive' | 'emissiveIntensity' | 'opacity' | 'visible' | 'scale' | 'position' | 'rotation' | 'statusText';
export type BehaviorTransform = { kind: 'direct' } | { kind: 'linear'; multiplier: number; offset: number; minimum?: number; maximum?: number } | { kind: 'map'; values: Record<string, number | string | boolean> };
export interface BehaviorAction { target: 'equipment' | 'subpart' | 'material' | 'indicator'; targetId?: string; attribute: BehaviorAttribute; value: string | number | boolean | Vector3Value; sourcePropertyId?: string; transform?: BehaviorTransform; }
export interface SceneBehaviorRule { id: string; name: string; description?: string; enabled: boolean; priority: number; condition: BehaviorCondition; actions: BehaviorAction[]; allowStaleOrFallback?: boolean; }
export interface BehaviorRuleResult { objectId: string; ruleId: string; truth: BehaviorTruth; reason?: string; used: Array<{ propertyId: string; value?: OperationalPropertyValue; status: OperationalPropertyRuntimeStatus; timestamp: string | null }>; appliedActionCount: number; overwrittenActionCount: number; }
export interface ResolvedBehaviorState { byObject: Record<string, Record<string, string | number | boolean | Vector3Value>>; byTarget: Record<string, Record<string, Record<string, string | number | boolean | Vector3Value>>>; results: BehaviorRuleResult[]; active: number; indeterminate: number; errors: number; overwritten: number; applied: number; }
export type BehaviorRuntimePatch = { color?: string; emissive?: string; emissiveIntensity?: number; opacity?: number; visible?: boolean; position?: Vector3Value; rotation?: Vector3Value; scale?: Vector3Value; label?: string };

export function behaviorOutputToRuntimePatch(state: Record<string, string | number | boolean | Vector3Value>): BehaviorRuntimePatch {
  return {
    ...(typeof state.color === 'string' ? { color: state.color } : {}),
    ...(typeof state.emissive === 'string' ? { emissive: state.emissive } : {}),
    ...(typeof state.emissiveIntensity === 'number' ? { emissiveIntensity: state.emissiveIntensity } : {}),
    ...(typeof state.opacity === 'number' ? { opacity: state.opacity } : {}),
    ...(typeof state.visible === 'boolean' ? { visible: state.visible } : {}),
    ...(typeof state.statusText === 'string' ? { label: state.statusText } : {}),
    ...(vector(state.scale) ? { scale: state.scale } : {}),
    ...(vector(state.position) ? { position: state.position } : {}),
    ...(vector(state.rotation) ? { rotation: state.rotation } : {}),
  };
}

const MAX_DEPTH = 6;
const MAX_CONDITIONS = 32;
const MAX_ACTIONS = 32;
const MAX_RULES = 64;
const MAX_TEXT = 500;
const QUALITY_STATUSES: OperationalPropertyRuntimeStatus[] = ['fixed', 'simulated', 'waiting', 'valid', 'uncertain', 'unknown-quality', 'bad-quality', 'stale', 'not-found', 'no-communication', 'access-denied', 'timeout', 'rate-limited', 'conversion-error', 'fallback', 'initial'];
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const scalar = (value: unknown): value is string | number | boolean => typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
const vector = (value: unknown): value is Vector3Value => record(value) && ['x', 'y', 'z'].every((axis) => typeof value[axis] === 'number' && Number.isFinite(value[axis]));

export function validateBehaviorCondition(condition: unknown, depth = 0, budget = { count: 0 }): condition is BehaviorCondition {
  budget.count += 1;
  if (depth > MAX_DEPTH || budget.count > MAX_CONDITIONS || !record(condition)) {return false;}
  if (condition.kind === 'and' || condition.kind === 'or') {return Array.isArray(condition.conditions) && condition.conditions.length >= 1 && condition.conditions.length <= MAX_CONDITIONS && condition.conditions.every((item) => validateBehaviorCondition(item, depth + 1, budget));}
  if (condition.kind === 'not') {return validateBehaviorCondition(condition.condition, depth + 1, budget);}
  if (condition.kind === 'quality') {return typeof condition.propertyId === 'string' && condition.propertyId.length <= 80 && QUALITY_STATUSES.includes(condition.status as OperationalPropertyRuntimeStatus);}
  if (condition.kind !== 'comparison' || typeof condition.propertyId !== 'string' || condition.propertyId.length > 80 || !['eq','neq','gt','gte','lt','lte','between','outside','contains','startsWith','endsWith','in','magnitudeGt','magnitudeGte','magnitudeLt','magnitudeLte'].includes(String(condition.operator)) || !scalar(condition.value) || typeof condition.value === 'string' && condition.value.length > MAX_TEXT) {return false;}
  return (condition.upper === undefined || (typeof condition.upper === 'number' && Number.isFinite(condition.upper))) && (condition.axis === undefined || ['x','y','z'].includes(String(condition.axis))) && (condition.values === undefined || (Array.isArray(condition.values) && condition.values.length <= 64 && condition.values.every(scalar)));
}

export function validateBehaviorRule(rule: unknown): rule is SceneBehaviorRule {
  if (!record(rule) || typeof rule.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(rule.id) || typeof rule.name !== 'string' || !rule.name.trim() || rule.name.length > MAX_TEXT || (rule.description !== undefined && (typeof rule.description !== 'string' || rule.description.length > MAX_TEXT)) || typeof rule.enabled !== 'boolean' || typeof rule.priority !== 'number' || !Number.isInteger(rule.priority) || rule.priority < -10000 || rule.priority > 10000 || (rule.allowStaleOrFallback !== undefined && typeof rule.allowStaleOrFallback !== 'boolean') || !validateBehaviorCondition(rule.condition) || !Array.isArray(rule.actions) || rule.actions.length < 1 || rule.actions.length > MAX_ACTIONS) {return false;}
  return rule.actions.every((action) => {
    if (!record(action) || !['equipment','subpart','material','indicator'].includes(String(action.target)) || typeof action.target !== 'string' || ['subpart','material'].includes(action.target) && (typeof action.targetId !== 'string' || action.targetId.length > 80) || typeof action.targetId !== 'undefined' && (typeof action.targetId !== 'string' || action.targetId.length > 80) || !['color','emissive','emissiveIntensity','opacity','visible','scale','position','rotation','statusText'].includes(String(action.attribute)) || action.target === 'indicator' && action.attribute !== 'statusText') {return false;}
    const valueOk = action.attribute === 'position' || action.attribute === 'rotation' || action.attribute === 'scale' ? vector(action.value)
      && (action.attribute === 'position' ? ['x','y','z'].every((axis) => Math.abs((action.value as Vector3Value)[axis as 'x'|'y'|'z']) <= 10_000) : action.attribute === 'rotation' ? ['x','y','z'].every((axis) => Math.abs((action.value as Vector3Value)[axis as 'x'|'y'|'z']) <= Math.PI * 200) : ['x','y','z'].every((axis) => (action.value as Vector3Value)[axis as 'x'|'y'|'z'] >= 0.05 && (action.value as Vector3Value)[axis as 'x'|'y'|'z'] <= 100)) : scalar(action.value);
    if (!valueOk || (action.attribute === 'color' || action.attribute === 'emissive') && (typeof action.value !== 'string' || !/^#[0-9a-f]{6}$/i.test(action.value)) || action.attribute === 'statusText' && (typeof action.value !== 'string' || action.value.length > MAX_TEXT) || action.attribute === 'opacity' && (typeof action.value !== 'number' || action.value < 0 || action.value > 1) || action.attribute === 'emissiveIntensity' && (typeof action.value !== 'number' || action.value < 0 || action.value > 10) || action.attribute === 'visible' && typeof action.value !== 'boolean') {return false;}
    if (action.sourcePropertyId !== undefined && (typeof action.sourcePropertyId !== 'string' || action.sourcePropertyId.length > 80)) {return false;}
    if (action.transform !== undefined) {
      if (!record(action.transform)) {return false;}
      if (action.transform.kind === 'linear') {return typeof action.transform.multiplier === 'number' && Number.isFinite(action.transform.multiplier) && typeof action.transform.offset === 'number' && Number.isFinite(action.transform.offset) && (action.transform.minimum === undefined || typeof action.transform.minimum === 'number' && Number.isFinite(action.transform.minimum)) && (action.transform.maximum === undefined || typeof action.transform.maximum === 'number' && Number.isFinite(action.transform.maximum)) && !(typeof action.transform.minimum === 'number' && typeof action.transform.maximum === 'number' && action.transform.minimum > action.transform.maximum);}
      if (action.transform.kind === 'map') {return record(action.transform.values) && Object.keys(action.transform.values).length <= 64 && Object.values(action.transform.values).every(scalar);}
      return action.transform.kind === 'direct';
    }
    return true;
  });
}

export function validateBehaviorRules(rules: unknown): rules is SceneBehaviorRule[] {return Array.isArray(rules) && rules.length <= MAX_RULES && rules.every(validateBehaviorRule) && new Set(rules.map((rule) => (rule as SceneBehaviorRule).id)).size === rules.length;}

export function behaviorConditionPropertyIds(condition: BehaviorCondition): string[] {
  if (condition.kind === 'comparison' || condition.kind === 'quality') {return [condition.propertyId];}
  if (condition.kind === 'not') {return behaviorConditionPropertyIds(condition.condition);}
  return condition.conditions.flatMap(behaviorConditionPropertyIds);
}

export function behaviorRuleReferencesAreValid(rules: readonly SceneBehaviorRule[], properties: readonly OperationalPropertyDocument[], customNodes: ReadonlyArray<{ id: string; kind: string }> = []): boolean {
  const byId = new Map(properties.map((property) => [property.id, property]));
  const conditionMatches = (condition: BehaviorCondition): boolean => {
    if (condition.kind === 'and' || condition.kind === 'or') {return condition.conditions.every(conditionMatches);}
    if (condition.kind === 'not') {return conditionMatches(condition.condition);}
    if (condition.kind === 'quality') {return byId.has(condition.propertyId);}
    if (condition.kind !== 'comparison') {return false;}
    const property = byId.get(condition.propertyId);
    if (!property) {return false;}
    const numericOperator = ['gt','gte','lt','lte','between','outside','magnitudeGt','magnitudeGte','magnitudeLt','magnitudeLte'].includes(condition.operator);
    if (numericOperator && (property.type !== 'number' && !(property.type === 'vector' && condition.operator.startsWith('magnitude')) || typeof condition.value !== 'number')) {return false;}
    if (condition.axis && property.type !== 'vector') {return false;}
    if (['contains','startsWith','endsWith'].includes(condition.operator) && !['text','enum','state'].includes(property.type)) {return false;}
    if (condition.operator === 'in') {return Boolean(condition.values?.length);}
    const expectedType = condition.axis || condition.operator.startsWith('magnitude') ? 'number' : property.type === 'vector' ? 'object' : property.type === 'number' ? 'number' : property.type === 'boolean' ? 'boolean' : 'string';
    return typeof condition.value === expectedType;
  };
  return rules.every((rule) => conditionMatches(rule.condition) && rule.actions.every((action) => {
    if ((action.target === 'subpart' || action.target === 'material') && action.attribute === 'statusText') {return false;}
    if (action.target === 'subpart' && !customNodes.some((node) => node.id === action.targetId)) {return false;}
    if (action.target === 'material' && !customNodes.some((node) => node.id === action.targetId && node.kind === 'mesh')) {return false;}
    if (!action.sourcePropertyId) {return true;}
    const property = byId.get(action.sourcePropertyId);
    if (!property) {return false;}
    const numericOutput = ['opacity','emissiveIntensity'].includes(action.attribute);
    const vectorOutput = ['position','rotation','scale'].includes(action.attribute);
    const colorOutput = ['color','emissive'].includes(action.attribute);
    if (action.transform?.kind === 'linear') {return property.type === 'number' && numericOutput;}
    if (action.transform?.kind === 'map') {return true;}
    if (numericOutput) {return property.type === 'number';}
    if (vectorOutput) {return property.type === 'vector';}
    if (colorOutput) {return property.type === 'color';}
    if (action.attribute === 'visible') {return property.type === 'boolean';}
    if (action.attribute === 'statusText') {return ['text','enum','state'].includes(property.type);}
    return true;
  }));
}

function compare(value: OperationalPropertyValue, condition: Extract<BehaviorCondition, { kind: 'comparison' }>): boolean | undefined {
  const expected = condition.value;
  if (condition.operator === 'in') {return condition.values ? condition.values.some((item) => Object.is(item, value)) : undefined;}
  if (condition.operator === 'contains' || condition.operator === 'startsWith' || condition.operator === 'endsWith') {
    if (typeof value !== 'string' || typeof expected !== 'string') {return undefined;}
    return condition.operator === 'contains' ? value.includes(expected) : condition.operator === 'startsWith' ? value.startsWith(expected) : value.endsWith(expected);
  }
  if (condition.operator.startsWith('magnitude')) {
    if (!vector(value) || typeof expected !== 'number') {return undefined;}
    const magnitude = Math.hypot(value.x, value.y, value.z);
    return condition.operator === 'magnitudeGt' ? magnitude > expected : condition.operator === 'magnitudeGte' ? magnitude >= expected : condition.operator === 'magnitudeLt' ? magnitude < expected : magnitude <= expected;
  }
  const actual = condition.axis && vector(value) ? value[condition.axis] : value;
  if (typeof actual !== typeof expected) {return undefined;}
  switch (condition.operator) {
    case 'eq': return Object.is(actual, expected);
    case 'neq': return !Object.is(actual, expected);
    case 'gt': return typeof actual === 'number' && typeof expected === 'number' ? actual > expected : undefined;
    case 'gte': return typeof actual === 'number' && typeof expected === 'number' ? actual >= expected : undefined;
    case 'lt': return typeof actual === 'number' && typeof expected === 'number' ? actual < expected : undefined;
    case 'lte': return typeof actual === 'number' && typeof expected === 'number' ? actual <= expected : undefined;
    case 'between': return typeof actual === 'number' && typeof expected === 'number' && typeof condition.upper === 'number' ? actual >= expected && actual <= condition.upper : undefined;
    case 'outside': return typeof actual === 'number' && typeof expected === 'number' && typeof condition.upper === 'number' ? actual < expected || actual > condition.upper : undefined;
    default: return undefined;
  }
}

type Evaluation = { truth: BehaviorTruth; reason?: string; used: BehaviorRuleResult['used'] };
function evaluateCondition(condition: BehaviorCondition, objectId: string, properties: Map<string, OperationalPropertyDocument>, values: OperationalPropertyRuntimeState, allowStale: boolean): Evaluation {
  if (condition.kind === 'and' || condition.kind === 'or') {
    const results = condition.conditions.map((item) => evaluateCondition(item, objectId, properties, values, allowStale));
    const truth: BehaviorTruth = condition.kind === 'and' ? results.some((item) => item.truth === 'false') ? 'false' : results.every((item) => item.truth === 'true') ? 'true' : 'indeterminate' : results.some((item) => item.truth === 'true') ? 'true' : results.every((item) => item.truth === 'false') ? 'false' : 'indeterminate';
    return { truth, reason: results.find((item) => item.reason)?.reason, used: results.flatMap((item) => item.used) };
  }
  if (condition.kind === 'not') {const result = evaluateCondition(condition.condition, objectId, properties, values, allowStale); return { ...result, truth: result.truth === 'true' ? 'false' : result.truth === 'false' ? 'true' : 'indeterminate' };}
  if (condition.kind !== 'quality' && condition.kind !== 'comparison') {return { truth: 'indeterminate', reason: 'Tipo de condição inválido', used: [] };}
  const property = properties.get(condition.propertyId);
  if (!property) {return { truth: 'indeterminate', reason: `Propriedade removida: ${condition.propertyId}`, used: [] };}
  const runtimeValue = values[operationalPropertyRuntimeKey(objectId, condition.propertyId)];
  const initialStatus: OperationalPropertyRuntimeStatus = property.origin === 'simulation' ? 'simulated' : property.origin === 'fixed' ? 'fixed' : 'waiting';
  const value = runtimeValue ?? { value: property.initialValue, status: initialStatus, quality: 'unknown' as const, timestamp: null, source: property.origin === 'simulation' ? 'simulation' as const : property.origin === 'fixed' ? 'fixed' as const : 'initial' as const };
  const used = [{ propertyId: property.id, value: value.value, status: value.status, timestamp: value.timestamp }];
  if (condition.kind === 'quality') {return { truth: value.status === condition.status ? 'true' : 'false', used };}
  if (condition.kind !== 'comparison') {return { truth: 'indeterminate', reason: 'Tipo de condição inválido', used };}
  const usable = value.status === 'valid' || value.status === 'fixed' || value.status === 'simulated' || value.status === 'initial' || (allowStale && ['stale','fallback','uncertain','unknown-quality'].includes(value.status));
  if (!usable) {return { truth: 'indeterminate', reason: `Dado ${property.name}: ${value.status}`, used };}
  const result = compare(value.value, condition);
  return result === undefined ? { truth: 'indeterminate', reason: `Tipo incompatível em ${property.name}`, used } : { truth: result ? 'true' : 'false', used };
}

/** Reuses the rule evaluator for animation gates; no second condition interpreter is created. */
export function evaluateBehaviorCondition(object: SceneObjectDocument, condition: BehaviorCondition, values: OperationalPropertyRuntimeState, allowStaleOrFallback = false): BehaviorTruth {
  if (!validateBehaviorCondition(condition)) {return 'indeterminate';}
  const properties = new Map((object.operationalProperties ?? []).map((property) => [property.id, property]));
  return evaluateCondition(condition, object.id, properties, values, allowStaleOrFallback).truth;
}

function transformValue(action: BehaviorAction, objectId: string, properties: Map<string, OperationalPropertyDocument>, values: OperationalPropertyRuntimeState, allowStale: boolean): string | number | boolean | Vector3Value | undefined {
  let value: string | number | boolean | Vector3Value = action.value as string | number | boolean | Vector3Value;
  if (action.sourcePropertyId) {
    const property = properties.get(action.sourcePropertyId);
    const runtime = values[operationalPropertyRuntimeKey(objectId, action.sourcePropertyId)];
    if (!property) {return undefined;}
    const current = runtime?.value ?? property.initialValue;
    const status = runtime?.status ?? (property.origin === 'simulation' ? 'simulated' : property.origin === 'fixed' ? 'fixed' : 'waiting');
    if (!['valid','fixed','simulated','initial'].includes(status) && !(allowStale && ['stale','fallback','uncertain','unknown-quality'].includes(status))) {return undefined;}
    value = current;
  }
  if (!action.transform || action.transform.kind === 'direct') {return value;}
  if (action.transform.kind === 'map') {return action.transform.values[String(value)] ?? undefined;}
  if (typeof value !== 'number') {return undefined;}
  const result = Math.min(action.transform.maximum ?? Number.POSITIVE_INFINITY, Math.max(action.transform.minimum ?? Number.NEGATIVE_INFINITY, value * action.transform.multiplier + action.transform.offset));
  return Number.isFinite(result) ? result : undefined;
}

export function evaluateBehaviorRules(objects: readonly SceneObjectDocument[], values: OperationalPropertyRuntimeState): ResolvedBehaviorState {
  const byObject: ResolvedBehaviorState['byObject'] = {};
  const byTarget: ResolvedBehaviorState['byTarget'] = {};
  const results: BehaviorRuleResult[] = [];
  let active = 0; let indeterminate = 0; let errors = 0; let overwritten = 0; let applied = 0;
  for (const object of objects) {
    const rules = object.behaviorRules ?? [];
    if (!validateBehaviorRules(rules)) {errors += 1; continue;}
    const properties = new Map((object.operationalProperties ?? []).map((property) => [property.id, property]));
    const candidates: Array<{ rule: SceneBehaviorRule; key: string; target: 'equipment'|'subpart'|'material'|'indicator'; targetId?: string; attribute: BehaviorAttribute; value: string | number | boolean | Vector3Value }> = [];
    for (const rule of rules) {
      const evaluation = evaluateCondition(rule.condition, object.id, properties, values, Boolean(rule.allowStaleOrFallback));
      const result: BehaviorRuleResult = { objectId: object.id, ruleId: rule.id, truth: rule.enabled ? evaluation.truth : 'false', ...(evaluation.reason ? { reason: evaluation.reason } : {}), used: evaluation.used, appliedActionCount: 0, overwrittenActionCount: 0 };
      results.push(result);
      if (!rule.enabled) {continue;}
      if (evaluation.truth === 'indeterminate') {indeterminate += 1; continue;}
      if (evaluation.truth !== 'true') {continue;}
      active += 1;
      rule.actions.forEach((action) => {
        if (action.target === 'subpart' && !object.customModel?.nodes.some((node) => node.id === action.targetId)) {result.reason = `Subparte inexistente: ${action.targetId ?? ''}`; errors += 1; return;}
        if (action.target === 'material' && !object.customModel?.nodes.some((node) => node.id === action.targetId && node.kind === 'mesh')) {result.reason = `Material inexistente: ${action.targetId ?? ''}`; errors += 1; return;}
        if (action.target === 'indicator' && action.attribute !== 'statusText') {result.reason = 'O indicador aceita somente texto de estado'; errors += 1; return;}
        const value = transformValue(action, object.id, properties, values, Boolean(rule.allowStaleOrFallback));
        if (value === undefined || !resolvedActionIsSafe(action.attribute, value)) {result.reason = 'Valor de ação inválido ou indisponível'; errors += 1; return;}
        const target = action.target === 'indicator' ? 'equipment' : action.target;
        candidates.push({ rule, key: `${target}:${action.targetId ?? ''}:${action.attribute}`, target, targetId: action.targetId, attribute: action.attribute, value });
      });
    }
    const ordered = candidates.sort((a, b) => b.rule.priority - a.rule.priority || (a.rule.id < b.rule.id ? -1 : a.rule.id > b.rule.id ? 1 : 0));
    const resolved: Record<string, string | number | boolean | Vector3Value> = {};
    const targets: Record<string, Record<string, string | number | boolean | Vector3Value>> = {};
    const winning = new Map<string, string>();
    for (const candidate of ordered) {
      if (!winning.has(candidate.key)) {
        winning.set(candidate.key, candidate.rule.id);
        if (candidate.target === 'equipment') {resolved[candidate.attribute] = candidate.value;}
        else {const targetKey = candidate.targetId!; targets[targetKey] = { ...(targets[targetKey] ?? {}), [candidate.attribute]: candidate.value };}
        applied += 1;
      }
      else {overwritten += 1; const prior = results.find((result) => result.objectId === object.id && result.ruleId === candidate.rule.id); if (prior) {prior.overwrittenActionCount += 1;}}
    }
    for (const result of results.filter((item) => item.objectId === object.id && winning.has(item.ruleId))) {result.appliedActionCount = Object.values(winning).filter((id) => id === result.ruleId).length;}
    if (Object.keys(resolved).length) {byObject[object.id] = resolved;}
    if (Object.keys(targets).length) {byTarget[object.id] = targets;}
  }
  return { byObject, byTarget, results, active, indeterminate, errors, overwritten, applied };
}

function resolvedActionIsSafe(attribute: BehaviorAttribute, value: string | number | boolean | Vector3Value): boolean {
  if (attribute === 'position') {return vector(value) && ['x','y','z'].every((axis) => Math.abs(value[axis as 'x'|'y'|'z']) <= 10_000);}
  if (attribute === 'rotation') {return vector(value) && ['x','y','z'].every((axis) => Math.abs(value[axis as 'x'|'y'|'z']) <= Math.PI * 200);}
  if (attribute === 'scale') {return vector(value) && ['x','y','z'].every((axis) => value[axis as 'x'|'y'|'z'] >= 0.05 && value[axis as 'x'|'y'|'z'] <= 100);}
  if (attribute === 'opacity') {return typeof value === 'number' && value >= 0 && value <= 1;}
  if (attribute === 'emissiveIntensity') {return typeof value === 'number' && value >= 0 && value <= 10;}
  if (attribute === 'color' || attribute === 'emissive') {return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);}
  if (attribute === 'visible') {return typeof value === 'boolean';}
  if (attribute === 'statusText') {return typeof value === 'string' && value.length <= MAX_TEXT;}
  return scalar(value);
}
