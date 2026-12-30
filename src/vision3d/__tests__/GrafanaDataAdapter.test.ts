import { getPiPointsCurrentValues, getPiTrendsHistoryForRange } from '../../pi/piDataSource';
import { getBindingKey } from '../../pi/piPointBinding';
import { loadPiSamples } from '../data/GrafanaDataAdapter';
import type { SceneBinding } from '../scene/SceneDocument';

jest.mock('../../pi/piDataSource', () => ({
  getPiPointsCurrentValues: jest.fn(),
  getPiTrendsHistoryForRange: jest.fn(),
}));

const source = { dataSourceUid: 'pi-test', serverPath: 'PISERVER', pointName: 'MOTOR_RPM', webId: 'web-id', engineeringUnit: 'rpm' };
const first: SceneBinding = { property: 'rotationSpeed', field: 'motor-rpm', factor: 1, offset: 0, onInvalid: 'stop', source };
const second: SceneBinding = { ...first, property: 'lineSpeed', field: 'line-speed' };

describe('Grafana/PIMS 3D data adapter', () => {
  const currentMock = getPiPointsCurrentValues as jest.MockedFunction<typeof getPiPointsCurrentValues>;
  const historyMock = getPiTrendsHistoryForRange as jest.MockedFunction<typeof getPiTrendsHistoryForRange>;

  beforeEach(() => { jest.clearAllMocks(); });

  it('queries a repeated current PI point once and fans the normalized sample to each binding', async () => {
    currentMock.mockResolvedValue({
      [getBindingKey({ dataSourceUid: source.dataSourceUid, serverPath: source.serverPath, pointName: source.pointName, webId: source.webId })]: {
        status: 'success', value: { value: 1200, timestamp: new Date().toISOString(), unit: 'rpm' },
      },
    });
    const samples = await loadPiSamples([first, second], 'online');
    expect(currentMock).toHaveBeenCalledTimes(1);
    expect(currentMock.mock.calls[0][0]).toHaveLength(1);
    expect(samples['motor-rpm'].value).toBe(1200);
    expect(samples['line-speed'].value).toBe(1200);
    expect(samples['motor-rpm'].quality).toBe('unknown');
    expect(samples['motor-rpm'].source).toBe('pi');
  });

  it.each([10, 50, 100, 250])('batches synthetic operational bindings for %i equipment instances by unique tag', async (instanceCount) => {
    currentMock.mockResolvedValue({
      [getBindingKey({ dataSourceUid: source.dataSourceUid, serverPath: source.serverPath, pointName: source.pointName, webId: source.webId })]: {
        status: 'success', value: { value: 1200, timestamp: new Date().toISOString(), unit: 'rpm' },
      },
    });
    const bindings = Array.from({ length: instanceCount }, (_, index) => ({
      field: `instance-${index}-rpm`,
      source,
      refreshIntervalMs: 10_000,
    }));
    const startedAt = performance.now();
    const samples = await loadPiSamples(bindings, 'online');
    const elapsedMs = performance.now() - startedAt;
    expect(currentMock).toHaveBeenCalledTimes(1);
    expect(currentMock.mock.calls[0][0]).toHaveLength(1);
    expect(Object.keys(samples)).toHaveLength(instanceCount);
    expect(Object.values(samples).every((item) => item.value === 1200)).toBe(true);
    expect(Number.isFinite(elapsedMs)).toBe(true);
    expect(elapsedMs).toBeLessThan(5000);
  });

  it('sends 250 distinct tags through one reader batch and reports missing mock responses as no-data', async () => {
    currentMock.mockResolvedValue({});
    const bindings = Array.from({ length: 250 }, (_, index) => ({ field: `distinct-${index}`, source: { ...source, pointName: `MOTOR_${index}` } }));
    const startedAt = performance.now();
    const samples = await loadPiSamples(bindings, 'online');
    const elapsedMs = performance.now() - startedAt;
    expect(currentMock).toHaveBeenCalledTimes(1);
    expect(currentMock.mock.calls[0][0]).toHaveLength(250);
    expect(Object.keys(samples)).toHaveLength(250);
    expect(Object.values(samples).every((item) => item.updateState === 'error' && item.value === null)).toBe(true);
    expect(Number.isFinite(elapsedMs)).toBe(true);
    expect(elapsedMs).toBeLessThan(5000);
  });

  it('selects the nearest historical digital state and never converts text to a number', async () => {
    historyMock.mockResolvedValue({
      [getBindingKey({ dataSourceUid: source.dataSourceUid, serverPath: source.serverPath, pointName: source.pointName, webId: source.webId })]: {
        status: 'success', series: { pointName: source.pointName, points: [], states: [{ time: 10_000, value: 'Stopped' }, { time: 20_000, value: 'Running' }] },
      },
    });
    const samples = await loadPiSamples([first], 'historical', { at: 18_000, windowMs: 60_000 });
    expect(historyMock).toHaveBeenCalledTimes(1);
    expect(samples['motor-rpm'].value).toBe('Running');
    expect(samples['motor-rpm'].valueType).toBe('string');
    expect(samples['motor-rpm'].quality).toBe('unknown');
  });

  it('surfaces unavailable current values as errors without zero or simulation fallback', async () => {
    currentMock.mockResolvedValue({
      [getBindingKey({ dataSourceUid: source.dataSourceUid, serverPath: source.serverPath, pointName: source.pointName, webId: source.webId })]: { status: 'error', error: new Error('offline') },
    });
    const samples = await loadPiSamples([first], 'online');
    expect(samples['motor-rpm'].value).toBeNull();
    expect(samples['motor-rpm'].updateState).toBe('error');
    expect(samples['motor-rpm'].source).toBe('pi');
  });

  it('preserves a Retry-After delay from the existing reader error without exposing its details', async () => {
    const error = Object.assign(new Error('HTTP 429 rate limited'), { retryAfter: '3' });
    currentMock.mockResolvedValue({
      [getBindingKey({ dataSourceUid: source.dataSourceUid, serverPath: source.serverPath, pointName: source.pointName, webId: source.webId })]: { status: 'error', error },
    });
    const samples = await loadPiSamples([first], 'online');
    expect(samples['motor-rpm']).toMatchObject({ value: null, updateState: 'error', retryAfterMs: 3000 });
    expect(samples['motor-rpm'].error).toContain('429');
  });
});
