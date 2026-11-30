import type { DataSample, SceneBinding } from '../scene/SceneDocument';

export function transformBindingValue(binding: SceneBinding, value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {return undefined;}
  const transformed = value * binding.factor + binding.offset;
  return Number.isFinite(transformed) ? transformed : undefined;
}

export function resolveBindingSample(binding: SceneBinding, sample: DataSample | undefined, now = Date.now()): number | boolean | undefined {
  if (!sample || sample.updateState !== 'current' || sample.quality === 'bad' || sample.value === null) {return undefined;}
  if (sample.timestamp !== null) {
    const timestamp = Date.parse(sample.timestamp);
    if (!Number.isFinite(timestamp) || now - timestamp > 5 * 60_000 || timestamp - now > 60_000) {return undefined;}
  }
  if (binding.property === 'alarm') {
    return typeof sample.value === 'boolean' ? sample.value : undefined;
  }
  return transformBindingValue(binding, sample.value);
}
