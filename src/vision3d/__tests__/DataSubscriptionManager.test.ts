import { DataSubscriptionManager } from '../data/DataSubscriptionManager';
import type { DataReadBinding, DataSample, SceneBinding } from '../scene/SceneDocument';

const binding: SceneBinding = { property: 'rotationSpeed', field: 'rpm', factor: 1, offset: 0, onInvalid: 'stop', source: { dataSourceUid: 'source-1', serverPath: 'PI', pointName: 'MOTOR_RPM' } };
const sample: DataSample = { id: 'rpm', value: 20, valueType: 'number', timestamp: new Date().toISOString(), quality: 'unknown', updateState: 'current', source: 'pi' };

describe('vision3d centralized data subscription', () => {
  afterEach(() => jest.useRealTimers());

  it('loads once initially and stops polling after unsubscribe', async () => {
    jest.useFakeTimers();
    const loader = jest.fn().mockResolvedValue({ rpm: sample });
    const manager = new DataSubscriptionManager(loader);
    const onSamples = jest.fn();
    const unsubscribe = manager.subscribe([binding], 'online', 5000, onSamples, jest.fn());
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    unsubscribe();
    jest.advanceTimersByTime(10000);
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(onSamples).toHaveBeenCalledWith({ rpm: sample });
  });

  it('does not publish an obsolete result after a subscription is replaced', async () => {
    let resolveRequest: (value: Record<string, DataSample>) => void = () => {};
    const loader = jest.fn(() => new Promise<Record<string, DataSample>>((resolve) => { resolveRequest = resolve; }));
    const manager = new DataSubscriptionManager(loader);
    const onSamples = jest.fn();
    manager.subscribe([binding], 'historical', 10000, onSamples, jest.fn(), { at: Date.now() });
    manager.stop();
    resolveRequest({ rpm: sample });
    await Promise.resolve();
    await Promise.resolve();
    expect(onSamples).not.toHaveBeenCalled();
  });

  it('backs off after a temporary query failure and retries', async () => {
    jest.useFakeTimers();
    const loader = jest.fn().mockRejectedValueOnce(new Error('temporário')).mockResolvedValue({ rpm: sample });
    const manager = new DataSubscriptionManager(loader);
    const onError = jest.fn();
    manager.subscribe([binding], 'online', 1000, jest.fn(), onError);
    await Promise.resolve();
    await Promise.resolve();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1999);
    expect(loader).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(2);
    manager.stop();
  });

  it('polls bindings at their configured cadence without re-reading slower tags', async () => {
    jest.useFakeTimers();
    const slow = { ...binding, field: 'slow', source: { ...binding.source!, pointName: 'SLOW' }, refreshIntervalMs: 30_000 };
    const fast = { ...binding, field: 'fast', refreshIntervalMs: 5_000 };
    const loader = jest.fn((_requests: readonly DataReadBinding[]) => Promise.resolve({ rpm: sample, fast: sample, slow: sample }));
    const manager = new DataSubscriptionManager(loader);
    manager.subscribe([fast, slow], 'online', 10_000, jest.fn(), jest.fn());
    await Promise.resolve(); await Promise.resolve();
    expect(loader.mock.calls[0][0].map((item) => item.field)).toEqual(['fast', 'slow']);
    jest.advanceTimersByTime(5_000); await Promise.resolve(); await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(loader.mock.calls[1][0].map((item) => item.field)).toEqual(['fast']);
    jest.advanceTimersByTime(25_000); await Promise.resolve(); await Promise.resolve();
    expect(loader.mock.calls.some((call) => call[0].some((item) => item.field === 'slow'))).toBe(true);
    manager.stop();
  });

  it('honors Retry-After from a reader sample before the next request', async () => {
    jest.useFakeTimers();
    const rateLimited = { ...sample, value: null, updateState: 'error' as const, retryAfterMs: 5000, error: 'HTTP 429' };
    const loader = jest.fn().mockResolvedValueOnce({ rpm: rateLimited }).mockResolvedValue({ rpm: sample });
    const manager = new DataSubscriptionManager(loader);
    manager.subscribe([binding], 'online', 1000, jest.fn(), jest.fn());
    await Promise.resolve(); await Promise.resolve();
    jest.advanceTimersByTime(4999);
    expect(loader).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    await Promise.resolve(); await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(2);
    manager.stop();
  });
});
