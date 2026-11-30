import type { DataSample, SceneBinding } from '../scene/SceneDocument';

export function transformBindingValue(binding: SceneBinding, value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {return undefined;}
  if (binding.compare && !matchesComparison(value, binding.compare)) {return undefined;}
  let transformed: number;
  switch (binding.operation ?? 'linear') {
    case 'direct': transformed = value; break;
    case 'multiply': transformed = value * binding.factor; break;
    case 'divide': if (binding.factor === 0) {return undefined;} transformed = value / binding.factor; break;
    case 'clamp': transformed = value; break;
    case 'map': {
      const mapped = binding.stateMap?.[String(value)];
      return typeof mapped === 'number' && Number.isFinite(mapped) ? mapped : undefined;
    }
    case 'linear': transformed = value * binding.factor + binding.offset; break;
    default: return undefined;
  }
  if (!Number.isFinite(transformed)) {return undefined;}
  if (binding.minimum !== undefined) {transformed = Math.max(binding.minimum, transformed);}
  if (binding.maximum !== undefined) {transformed = Math.min(binding.maximum, transformed);}
  return Number.isFinite(transformed) ? transformed : undefined;
}

export function resolveBindingSample(binding: SceneBinding, sample: DataSample | undefined, now = Date.now()): number | boolean | string | undefined {
  if (!sample || sample.updateState !== 'current' || sample.quality === 'bad' || sample.value === null) {return undefined;}
  if (binding.compare && !matchesComparison(sample.value, binding.compare)) {return undefined;}
  if (sample.timestamp !== null) {
    const timestamp = Date.parse(sample.timestamp);
    const referenceTimestamp = Date.parse(sample.contextTimestamp ?? new Date(now).toISOString());
    if (!Number.isFinite(timestamp) || !Number.isFinite(referenceTimestamp) || referenceTimestamp - timestamp > (binding.staleAfterMs ?? 5 * 60_000) || timestamp - referenceTimestamp > 60_000) {return undefined;}
  }
  if (typeof sample.value === 'string') {
    const mapped = binding.stateMap?.[String(sample.value)];
    if (mapped !== undefined) {return mapped;}
    if (binding.property === 'operatingState' || binding.property === 'label' || binding.property === 'color' || binding.property === 'signalState' || binding.property === 'flowDirection') {return sample.value;}
    return undefined;
  }
  if (typeof sample.value === 'boolean') {
    const mapped = binding.stateMap?.[String(sample.value)];
    if (mapped !== undefined) {return mapped;}
    if (binding.property === 'alarm' || binding.property === 'visible' || binding.property === 'flowVisible') {return sample.value;}
    return undefined;
  }
  return transformBindingValue(binding, sample.value);
}

function matchesComparison(value: number | string | boolean, comparison: NonNullable<SceneBinding['compare']>): boolean {
  const expected = comparison.value;
  switch (comparison.operator) {
    case 'lt': return typeof value === 'number' && typeof expected === 'number' && value < expected;
    case 'lte': return typeof value === 'number' && typeof expected === 'number' && value <= expected;
    case 'gt': return typeof value === 'number' && typeof expected === 'number' && value > expected;
    case 'gte': return typeof value === 'number' && typeof expected === 'number' && value >= expected;
    case 'eq': return value === expected;
    case 'between': return typeof value === 'number' && typeof expected === 'number' && typeof comparison.upper === 'number' && value >= expected && value <= comparison.upper;
    default: return false;
  }
}
