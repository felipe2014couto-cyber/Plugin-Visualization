import { getOperationalPropertyReadRequests, operationalPropertyRuntimeKey, updateOperationalPropertyRuntime } from '../data/OperationalPropertyRuntime';
import { createSceneObject, type DataSample, type OperationalPropertyDocument, type OperationalPropertyPiBinding, type SceneObjectDocument } from '../scene/SceneDocument';

const source = { dataSourceUid: 'pi-test', serverPath: 'PI-SERVER', pointName: 'MOTOR_RPM', engineeringUnit: 'rpm' };
const binding = (patch: Partial<OperationalPropertyPiBinding> = {}): OperationalPropertyPiBinding => ({ source, operation: 'direct', factor: 1, offset: 0, staleAfterMs: 60_000, refreshIntervalMs: 10_000, failurePolicy: 'hold-last', ...patch });
const sample = (value: DataSample['value'], patch: Partial<DataSample> = {}): DataSample => ({ id: 'sample', value, valueType: typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : value === null ? 'null' : 'string', timestamp: new Date(100_000).toISOString(), queriedAt: new Date(100_000).toISOString(), quality: 'good', updateState: 'current', source: 'pi', ...patch });
const withProperties = (...properties: OperationalPropertyDocument[]): SceneObjectDocument => ({ ...createSceneObject('motor', 1), id: 'motor-instance', operationalProperties: properties });

describe('custom operational PI property runtime', () => {
  it('deduplicates read requests by PI point key while retaining independent per-instance fields', () => {
    const first = withProperties({ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 0, origin: 'pi', binding: binding() });
    const second = { ...withProperties({ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 0, origin: 'pi', binding: binding() }), id: 'motor-other' };
    const requests = getOperationalPropertyReadRequests([first, second]);
    expect(requests).toHaveLength(2);
    expect(new Set(requests.map((request) => `${request.source?.dataSourceUid}\0${request.source?.serverPath}\0${request.source?.pointName}`)).size).toBe(1);
    const values = updateOperationalPropertyRuntime([first, second], 'online', { [requests[0].field]: sample(1500), [requests[1].field]: sample(900) }, {}, 100_000);
    expect(values[operationalPropertyRuntimeKey(first.id, 'rpm')].value).toBe(1500);
    expect(values[operationalPropertyRuntimeKey(second.id, 'rpm')].value).toBe(900);
  });

  it.each([10, 50, 100, 250])('updates %i synthetic operational instances in one transient pass', (instanceCount) => {
    const objects = Array.from({ length: instanceCount }, (_, index) => ({ ...withProperties({ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 0, origin: 'pi', binding: binding() }), id: `motor-${index}` }));
    const requests = getOperationalPropertyReadRequests(objects);
    const samples = Object.fromEntries(requests.map((request, index) => [request.field, sample(index * 10)]));
    const startedAt = performance.now();
    const values = updateOperationalPropertyRuntime(objects, 'online', samples, {}, 100_000);
    const elapsedMs = performance.now() - startedAt;
    expect(requests).toHaveLength(instanceCount);
    expect(Object.keys(values)).toHaveLength(instanceCount);
    expect(elapsedMs).toBeLessThan(5000);
  });

  it('converts numeric values, applies limits and precision without evaluating code', () => {
    const object = withProperties({ id: 'temperature', name: 'Temperatura', description: '', type: 'number', initialValue: 0, minimum: 0, maximum: 100, origin: 'pi', binding: binding({ operation: 'linear', factor: 2, offset: 1, outputMaximum: 100, decimals: 1 }) });
    const request = getOperationalPropertyReadRequests([object])[0];
    const runtime = updateOperationalPropertyRuntime([object], 'online', { [request.field]: sample(55.26) }, {}, 100_000);
    expect(runtime[operationalPropertyRuntimeKey(object.id, 'temperature')]).toMatchObject({ value: 100, status: 'valid', quality: 'good', timestamp: new Date(100_000).toISOString(), unit: 'rpm' });
  });

  it('maps enum, boolean and color states, and rejects invalid conversions', () => {
    const object = withProperties(
      { id: 'state', name: 'Estado', description: '', type: 'enum', initialValue: 'Parado', options: ['Parado', 'Operando', 'Falha'], origin: 'pi', binding: binding({ operation: 'map', stateMap: { '0': 'Parado', '1': 'Operando', '2': 'Falha' } }) },
      { id: 'running', name: 'Ligado', description: '', type: 'boolean', initialValue: false, origin: 'pi', binding: binding({ stateMap: { '0': false, '1': true } }) },
      { id: 'color', name: 'Cor', description: '', type: 'color', initialValue: '#000000', origin: 'pi', binding: binding({ stateMap: { '1': '#19c37d' } }) },
      { id: 'bad', name: 'Inválido', description: '', type: 'number', initialValue: 7, origin: 'pi', binding: binding() },
    );
    const requests = getOperationalPropertyReadRequests([object]);
    const samples = Object.fromEntries(requests.map((request) => [request.field, sample(({ state: 1, running: 1, color: 1, bad: 'not numeric' } as Record<string, number | string>)[request.propertyId])]));
    const runtime = updateOperationalPropertyRuntime([object], 'online', samples, {}, 100_000);
    expect(runtime[operationalPropertyRuntimeKey(object.id, 'state')]).toMatchObject({ value: 'Operando', status: 'valid' });
    expect(runtime[operationalPropertyRuntimeKey(object.id, 'running')]).toMatchObject({ value: true, status: 'valid' });
    expect(runtime[operationalPropertyRuntimeKey(object.id, 'color')]).toMatchObject({ value: '#19c37d', status: 'valid' });
    expect(runtime[operationalPropertyRuntimeKey(object.id, 'bad')]).toMatchObject({ value: 7, status: 'conversion-error' });
  });

  it('updates vector axes independently and enforces per-axis fallback and stale state', () => {
    const object = withProperties({ id: 'position', name: 'Posição', description: '', type: 'vector', initialValue: { x: 0, y: 0, z: 0 }, origin: 'pi', vectorBindings: { x: binding(), z: binding({ failurePolicy: 'fallback', fallback: 4 }) } });
    const [xRequest, zRequest] = getOperationalPropertyReadRequests([object]);
    const runtime = updateOperationalPropertyRuntime([object], 'online', { [xRequest.field]: sample(3), [zRequest.field]: sample(null, { updateState: 'error', error: 'timeout', timestamp: null }) }, {}, 100_000);
    expect(runtime[operationalPropertyRuntimeKey(object.id, 'position')]).toMatchObject({ value: { x: 3, y: 0, z: 4 }, status: 'fallback', source: 'fallback' });
  });

  it.each([
    [{ quality: 'bad' as const }, 'bad-quality'],
    [{ updateState: 'stale' as const }, 'stale'],
    [{ updateState: 'error' as const, error: 'HTTP 401 access denied' }, 'access-denied'],
    [{ updateState: 'error' as const, error: 'HTTP 403 forbidden' }, 'access-denied'],
    [{ updateState: 'error' as const, error: 'HTTP 429 rate limit' }, 'rate-limited'],
    [{ updateState: 'error' as const, error: 'request timeout' }, 'timeout'],
    [{ updateState: 'no-data' as const, value: null }, 'not-found'],
  ])('keeps invalid PI data out of the valid path (%s)', (patch, status) => {
    const object = withProperties({ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 12, origin: 'pi', binding: binding({ failurePolicy: 'initial' }) });
    const request = getOperationalPropertyReadRequests([object])[0];
    const runtime = updateOperationalPropertyRuntime([object], 'online', { [request.field]: sample(99, patch) }, {}, 100_000);
    expect(runtime[operationalPropertyRuntimeKey(object.id, 'rpm')]).toMatchObject({ value: 12, status, source: 'initial' });
  });

  it('marks an old timestamp stale, uses fallback without claiming PI quality, and simulates without PI reads', () => {
    const object = withProperties({ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 12, origin: 'pi', binding: binding({ staleAfterMs: 1000, failurePolicy: 'fallback', fallback: 4 }) });
    const request = getOperationalPropertyReadRequests([object])[0];
    const stale = updateOperationalPropertyRuntime([object], 'online', { [request.field]: sample(99, { timestamp: new Date(1_000).toISOString() }) }, {}, 100_000);
    expect(stale[operationalPropertyRuntimeKey(object.id, 'rpm')]).toMatchObject({ value: 4, status: 'fallback', source: 'fallback', quality: 'good' });
    expect(updateOperationalPropertyRuntime([object], 'simulation', {})[operationalPropertyRuntimeKey(object.id, 'rpm')]).toMatchObject({ value: 12, status: 'simulated', source: 'simulation' });
    expect(getOperationalPropertyReadRequests([withProperties({ id: 'fixed', name: 'Fixa', description: '', type: 'number', initialValue: 1, origin: 'fixed' })])).toHaveLength(0);
  });

  it('does not call the initial value a held last-valid value before a successful PI sample', () => {
    const object = withProperties({ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 12, origin: 'pi', binding: binding({ failurePolicy: 'hold-last' }) });
    const request = getOperationalPropertyReadRequests([object])[0];
    const waiting = updateOperationalPropertyRuntime([object], 'online', {}, {}, 100_000);
    const failed = updateOperationalPropertyRuntime([object], 'online', { [request.field]: sample(null, { updateState: 'error', error: 'timeout', timestamp: null }) }, waiting, 100_000);
    expect(failed[operationalPropertyRuntimeKey(object.id, 'rpm')]).toMatchObject({ value: 12, status: 'timeout', source: 'initial' });
  });
});
