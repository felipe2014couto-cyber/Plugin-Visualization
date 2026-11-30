import { DataSubscriptionManager } from '../data/DataSubscriptionManager';
import type { DataSample, SceneBinding } from '../scene/SceneDocument';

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
});
