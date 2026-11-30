import { resolveBindingSample, transformBindingValue } from '../bindings/BindingEngine';
import type { DataSample, SceneBinding } from '../scene/SceneDocument';

const binding: SceneBinding = { property: 'rotationSpeed', field: 'speed', factor: 2, offset: 3, onInvalid: 'stop' };
const sample = (value: DataSample['value'], options: Partial<DataSample> = {}): DataSample => ({
  id: 'speed', value, valueType: typeof value === 'number' ? 'number' : value === null ? 'null' : typeof value as DataSample['valueType'],
  timestamp: '2025-01-01T00:00:00.000Z', quality: 'unknown', updateState: 'current', source: 'mock', ...options,
});

describe('vision3d data bindings', () => {
  it('applies the declarative linear transform to finite numeric data', () => {
    expect(transformBindingValue(binding, 4)).toBe(11);
    expect(transformBindingValue(binding, Infinity)).toBeUndefined();
    expect(transformBindingValue(binding, '4')).toBeUndefined();
  });

  it('does not convert missing, bad-quality, invalid or stale data into zero', () => {
    const now = Date.parse('2025-01-01T00:01:00.000Z');
    expect(resolveBindingSample(binding, undefined, now)).toBeUndefined();
    expect(resolveBindingSample(binding, sample(7, { quality: 'bad' }), now)).toBeUndefined();
    expect(resolveBindingSample(binding, sample(null), now)).toBeUndefined();
    expect(resolveBindingSample(binding, sample(7, { timestamp: '2024-12-31T23:00:00.000Z' }), now)).toBeUndefined();
  });

  it('preserves quality as unknown when the source cannot provide quality and accepts fresh values', () => {
    const value = sample(7);
    expect(value.quality).toBe('unknown');
    expect(resolveBindingSample(binding, value, Date.parse('2025-01-01T00:00:20.000Z'))).toBe(17);
  });

  it('supports a boolean alarm field without evaluating arbitrary expressions', () => {
    const alarm: SceneBinding = { property: 'alarm', field: 'alarm', factor: 1, offset: 0, onInvalid: 'hold' };
    const now = Date.parse('2025-01-01T00:00:20.000Z');
    expect(resolveBindingSample(alarm, sample(true), now)).toBe(true);
    expect(resolveBindingSample(alarm, sample('true'), now)).toBeUndefined();
  });

  it('supports division, bounds, and rejects division by zero and NaN', () => {
    expect(transformBindingValue({ ...binding, operation: 'divide', factor: 2, minimum: 0, maximum: 3 }, 10)).toBe(3);
    expect(transformBindingValue({ ...binding, operation: 'divide', factor: 0 }, 10)).toBeUndefined();
    expect(transformBindingValue(binding, NaN)).toBeUndefined();
  });

  it('maps digital text only through explicit state rules', () => {
    const state: SceneBinding = { ...binding, property: 'operatingState', stateMap: { Running: 'Em operação' } };
    const now = Date.parse('2025-01-01T00:00:20.000Z');
    expect(resolveBindingSample(state, sample('Running'), now)).toBe('Em operação');
    expect(resolveBindingSample(state, sample('Stopped'), now)).toBe('Stopped');
    expect(resolveBindingSample(binding, sample('12'), now)).toBeUndefined();
  });

  it('does not apply stale or bad quality data even when a state map exists', () => {
    const state: SceneBinding = { ...binding, property: 'operatingState', stateMap: { Running: 'Em operação' } };
    expect(resolveBindingSample(state, sample('Running', { quality: 'bad' }))).toBeUndefined();
    expect(resolveBindingSample(state, sample('Running', { updateState: 'stale' }))).toBeUndefined();
  });
});
