import type { DataSourceSrv } from '@grafana/runtime';
import { of, throwError, type Observable } from 'rxjs';
import { checkPiConnection, decodePiAlarmState, getPiDigitalStateSets, getPiPerformanceEquationPointAttributes, getPiPointDatabaseLimits, getPiPointDigitalStates, getPiPointMetadata, getPiPointRawCurrentValue, getPiRecordedRawHistory, getPiResource, PI_DATASOURCE_TYPE, probePiCapabilities, resolvePiDataSource, searchPiPointsWithStatus } from '../piDataSource';

function makeDataSource(overrides: Partial<{ uid: string; name: string; isDefault: boolean }> = {}) {
  return {
    uid: 'pi-default',
    name: 'PI Principal',
    type: PI_DATASOURCE_TYPE,
    isDefault: false,
    ...overrides,
  };
}

function makeDataSourceSrv(options: {
  dataSources?: Array<ReturnType<typeof makeDataSource>>;
  testDatasource?: () => Promise<unknown>;
  metricFindQuery?: (query: unknown, options: unknown) => Promise<unknown[]>;
  query?: (request: unknown) => Promise<unknown> | Observable<unknown>;
  getResource?: (path: string) => Promise<unknown>;
  instanceUid?: string;
  instanceType?: string;
}) {
  const getList = jest.fn(() => options.dataSources ?? []);
  const get = jest.fn(async (ref?: { uid?: string; type?: string }) => ({
    uid: options.instanceUid ?? ref?.uid ?? 'pi-default',
    type: options.instanceType ?? PI_DATASOURCE_TYPE,
    testDatasource: options.testDatasource ?? (async () => undefined),
    metricFindQuery: options.metricFindQuery ?? (async () => []),
    query: options.query ?? (async () => ({ data: [] })),
    getResource: options.getResource ?? (async () => ({})),
  }));
  return { getList, get } as unknown as Pick<DataSourceSrv, 'getList' | 'get'>;
}

it('decodifica o encoding documentado do Pialarm33 e rejeita set digital comum', () => {
  const states = [
    { value: 0, name: '----' },
    ...Array.from({ length: 18 }, (_, index) => ({ value: index + 1, name: `alarm-${index + 1}` })),
    { value: 19, name: 'LOW' }, { value: 20, name: 'HIGH' }, { value: 21, name: '3 3' },
  ];
  expect(decodePiAlarmState(states, { value: 0 })).toEqual({ conditionCode: 0, conditionText: '----', acknowledgementStatus: 0, priority: 0 });
  expect(decodePiAlarmState(states, { value: 1 })).toMatchObject({ conditionCode: 1, acknowledgementStatus: 0, priority: 1 });
  expect(decodePiAlarmState(states, { value: 5 })).toMatchObject({ conditionCode: 1, acknowledgementStatus: 1, priority: 2 });
  expect(decodePiAlarmState(states, { value: 8 })).toMatchObject({ conditionCode: 1, acknowledgementStatus: 2, priority: 2 });
  expect(decodePiAlarmState(states, { value: 20 })).toEqual({ conditionCode: 2, conditionText: 'HIGH', acknowledgementStatus: 0, priority: 0 });
  expect(() => decodePiAlarmState([{ value: 0, name: 'Off' }, { value: 1, name: 'On' }], { value: 1 })).toThrow('estrutura de Alarm State Set');
});

describe('PI data source integration', () => {
  it('preserva o Name de estado de sistema no valor atual raw mesmo com qualidade ruim', async () => {
    const getResource = jest.fn().mockResolvedValue({
      Timestamp: '2026-09-04T10:34:12Z',
      Value: { Name: 'Shutdown', Value: 254, IsSystem: true },
      Good: false,
      Questionable: false,
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });

    await expect(getPiPointRawCurrentValue({
      dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'STATUS', webId: 'point-webid',
    }, dataSourceSrv)).resolves.toEqual({
      value: { Name: 'Shutdown', Value: 254, IsSystem: true },
      timestamp: '2026-09-04T10:34:12.000Z',
      quality: { good: false, questionable: false },
    });
    expect(getResource).toHaveBeenCalledWith('/streams/point-webid/value');
  });

  it('lê atributos de candidato PE somente pelo recurso GET e preserva Location/ExDesc brutos', async () => {
    const getResource = jest.fn().mockResolvedValue({ Items: [
      { Name: 'pointsource', Value: 'R' }, { Name: 'exdesc', Value: "event=TRIGGER, Delay('INPUT',1,2)" },
      { Name: 'location3', Value: 17 }, { Name: 'location4', Value: 2 }, { Name: 'scan', Value: 1 },
      { Name: 'shutdown', Value: 0 }, { Name: 'ptclassname', Value: 'classic' }, { Name: 'pointtype', Value: 'Float32' },
    ] });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    await expect(getPiPerformanceEquationPointAttributes(
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'PE_OUT', webId: 'point-webid' }, dataSourceSrv,
    )).resolves.toEqual({
      name: 'PE_OUT', webId: 'point-webid', pointSource: 'R', exDesc: "event=TRIGGER, Delay('INPUT',1,2)",
      location3: 17, location4: 2, scan: 1, shutdown: 0, pointClass: 'classic', pointType: 'Float32',
    });
    expect(getResource).toHaveBeenCalledWith('/points/point-webid/attributes?selectedFields=Items.Name;Items.Value');
    expect(getResource.mock.calls.every(([path]) => typeof path === 'string' && path.startsWith('/'))).toBe(true);
  });

  it('envia startIndex explícito ao listar uma página limitada de PI Points', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/points/search')) throw new Error('advanced unavailable');
      if (path.includes('startIndex=25')) return { Items: [{ Name: 'PE_OUT', WebId: 'out', Path: '\\PIServers[pims]\\PE_OUT', PointType: 'Float32' }] };
      return { Items: [] };
    });
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })], getResource,
      metricFindQuery: async (query) => query && typeof query === 'object' && (query as { type?: string }).type === 'dataserver' ? [{ WebId: 'server' }] : [],
    });
    await expect(searchPiPointsWithStatus({ term: 'PE_*', limit: 1, startIndex: 25 }, dataSourceSrv))
      .resolves.toMatchObject({ results: [expect.objectContaining({ name: 'PE_OUT', webId: 'out' })], hasMore: false });
    expect(getResource).toHaveBeenCalledWith(expect.stringContaining('startIndex=25'));
  });

  it('normaliza recorded raw, preserva quality opcional e compartilha requests idênticos', async () => {
    const getResource = jest.fn().mockResolvedValue({ Items: [
      { Timestamp: '2026-01-01T00:00:00Z', Value: 'On', Good: true, Questionable: false },
      { Timestamp: '2026-01-01T00:01:00Z', Value: 'Off', Good: false, Substituted: true, Origin: 'recorded' },
    ] });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const binding = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'STATUS', webId: 'point-webid' };
    const range = { from: Date.parse('2026-01-01T00:00:00Z'), to: Date.parse('2026-01-01T00:02:00Z') };
    const [first, second] = await Promise.all([
      getPiRecordedRawHistory(binding, range, {}, dataSourceSrv),
      getPiRecordedRawHistory(binding, range, {}, dataSourceSrv),
    ]);
    expect(first).toEqual(second);
    expect(first).toEqual([
      { time: range.from, value: 'On', quality: { good: true, questionable: false } },
      { time: range.from + 60_000, value: 'Off', quality: { good: false, substituted: true }, origin: 'recorded' },
    ]);
    expect(getResource).toHaveBeenCalledTimes(1);
  });

  it('classifica erro de rota raw como unsupported e não mascara 403/500', async () => {
    const notFound = Object.assign(new Error('Not Found'), { status: 404 });
    const getResource = jest.fn().mockRejectedValue(notFound);
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const binding = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG', webId: 'point-webid' };
    const range = { from: 1, to: 2 };
    await expect(getPiRecordedRawHistory(binding, range, {}, dataSourceSrv)).rejects.toThrow('Not Found');
    await expect(getPiRecordedRawHistory(binding, range, {}, dataSourceSrv)).rejects.toThrow('não é suportado');
    expect(getResource).toHaveBeenCalledTimes(1);
  });

  it('produz relatório estruturado do recurso point e do recorded raw sem expor a série', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path === '/points/point-webid') return { Name: 'SINUSOID', PointType: 'Float32', Step: true, Id: 12345 };
      if (path.includes('/streams/point-webid/recorded')) return { Items: [
        { Timestamp: '2026-01-01T00:00:01Z', Value: 40, Good: true, Questionable: false },
        { Timestamp: '2026-01-01T00:01:01Z', Value: 60, Good: false, Substituted: true },
      ] };
      return {};
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const report = await probePiCapabilities(
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID', webId: 'point-webid' },
      { from: Date.parse('2026-01-01T00:00:00Z'), to: Date.parse('2026-01-01T00:02:00Z') },
      dataSourceSrv,
    );
    expect(report.pointResource.fields).toEqual(['Name', 'PointType', 'Step', 'Id']);
    expect(report.pointId).toEqual({ available: true, value: 12345 });
    expect(report.stepped).toEqual({ available: true, field: 'Step', value: true });
    expect(report.recordedRaw).toMatchObject({ itemCount: 2, qualityFlagsDetected: ['Good', 'Questionable', 'Substituted'] });
    expect(report.recordedRaw).not.toHaveProperty('items');
    expect(report.historicalQuality).toEqual({ available: true, flags: ['Good', 'Questionable', 'Substituted'] });
  });

  it('classifica rota recorded não suportada sem converter para No Data', async () => {
    const error = Object.assign(new Error('Not Found'), { status: 404 });
    const getResource = jest.fn(async (path: string) => {
      if (path === '/points/point-webid') return { Name: 'SINUSOID', PointType: 'Float32' };
      if (path.includes('/streams/point-webid/recorded')) throw error;
      return {};
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const report = await probePiCapabilities({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID', webId: 'point-webid' }, {}, dataSourceSrv);
    expect(report.recordedRaw.status).toBe('unsupported');
    expect(report.recordedRaw.itemCount).toBe(0);
  });

  it('acessa recurso relativo pelo proxy da datasource GPA e preserva erros', async () => {
    const getResource = jest.fn().mockResolvedValue({ PointID: 12345 });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });

    await expect(getPiResource('pi-default', '/points/point-webid', dataSourceSrv)).resolves.toEqual({ PointID: 12345 });
    expect(getResource).toHaveBeenCalledWith('/points/point-webid');
  });

  it('não aceita URL absoluta nem mascara ausência do resource handler', async () => {
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })] });
    await expect(getPiResource('pi-default', 'https://pi.local/points/x', dataSourceSrv)).rejects.toThrow('caminho relativo');

    const get = jest.fn(async () => ({ uid: 'pi-default', type: PI_DATASOURCE_TYPE, query: jest.fn(), testDatasource: jest.fn(), metricFindQuery: jest.fn() }));
    await expect(getPiResource('pi-default', '/points/x', { get } as unknown as Pick<DataSourceSrv, 'get'>))
      .rejects.toThrow('não expõe recursos');
  });

  it('propaga erro HTTP do resource handler', async () => {
    const getResource = jest.fn().mockRejectedValue(new Error('HTTP 403'));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    await expect(getPiResource('pi-default', '/points/point-webid', dataSourceSrv)).rejects.toThrow('HTTP 403');
  });

  it('obtém Zero e Span pelos metadados do PI Point', async () => {
    const getResource = jest.fn(async () => ({ Zero: -50, Span: 100 }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });

    await expect(getPiPointDatabaseLimits({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG', webId: 'point-webid' }, dataSourceSrv))
      .resolves.toEqual({ zero: -50, span: 100 });
    expect(getResource).toHaveBeenCalledWith('/points/point-webid');
  });

  it('combina os atributos completos usados no painel de informações da tag', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/points/meta-point/attributes')) {
        return { Items: [
          { Name: 'descriptor', Value: { Value: 'Motor principal' } },
          { Name: 'instrumenttag', Value: { Value: 'MTR-101' } },
          { Name: 'compdev', Value: { Value: 0 } },
          { Name: 'excdev', Value: { Value: 0.5 } },
          { Name: 'engunits', Value: { Value: 'Hz' } },
        ] };
      }
      if (path.startsWith('/points/meta-point')) return { Name: 'MOTOR_HZ', PointType: 'Float32', Zero: 0, Span: 100 };
      return {};
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });

    await expect(getPiPointMetadata({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'MOTOR_HZ', webId: 'meta-point' }, dataSourceSrv))
      .resolves.toEqual({ name: 'MOTOR_HZ', description: 'Motor principal', instrumentTag: 'MTR-101', pointType: 'Float32', zero: 0, span: 100, compDev: 0, excDev: 0.5, engineeringUnit: 'Hz' });
  });

  it('consulta o State Set real de uma PI Point Digital e reutiliza o cache', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/points/digital-point')) return { PointType: 'DIGITAL', DigitalSetWebId: 'set-motor' };
      if (path === '/enumerationsets/set-motor/enumerationvalues') return { Items: [{ Name: 'Parado', Value: 0 }, { Name: 'Ligado', Value: 1 }, { Name: 'Falha', Value: 2 }] };
      return {};
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const binding = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'MOTOR_STATUS', webId: 'digital-point', pointType: 'Digital' };

    await expect(getPiPointDigitalStates(binding, dataSourceSrv)).resolves.toMatchObject({
      isDigital: true,
      states: [{ name: 'Parado', value: 0 }, { name: 'Ligado', value: 1 }, { name: 'Falha', value: 2 }],
    });
    await getPiPointDigitalStates(binding, dataSourceSrv);
    expect(getResource).toHaveBeenCalledTimes(2);
  });

  it('busca DigitalSetName como Enumeration Set pelo Data Server do datasource GPA', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/points/gpa-digital-point')) return { PointType: 'Digital', DigitalSetName: 'MOTOR STATES' };
      if (path === '/dataservers/server-webid/enumerationsets?nameFilter=MOTOR%20STATES') {
        return { Items: [{ WebId: 'motor-set-webid', Name: 'MOTOR STATES', Links: { EnumerationValues: '/enumerationsets/motor-set-webid/enumerationvalues' } }] };
      }
      if (path === '/enumerationsets/motor-set-webid/enumerationvalues') return { Items: [{ Name: 'Off', Value: 0 }, { Name: 'On', Value: 1 }] };
      return {};
    });
    const metricFindQuery = jest.fn(async (query: unknown) => (
      (query as { type?: string }).type === 'dataserver' ? [{ WebId: 'server-webid' }] : []
    ));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource, metricFindQuery });

    await expect(getPiPointDigitalStates({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'MOTOR', webId: 'gpa-digital-point' }, dataSourceSrv))
      .resolves.toMatchObject({ isDigital: true, states: [{ name: 'Off', value: 0 }, { name: 'On', value: 1 }] });
    expect(getResource).toHaveBeenCalledWith('/dataservers/server-webid/enumerationsets?nameFilter=MOTOR%20STATES');
  });

  it('filtra localmente o Enumeration Set quando nameFilter não é suportado', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/points/filter-digital-point')) return { PointType: 'Digital', DigitalSetName: 'Estado_01' };
      if (path === '/dataservers/server-filter/enumerationsets?nameFilter=Estado_01') return { Items: [] };
      if (path === '/dataservers/server-filter/enumerationsets') {
        return { Items: [{ WebId: 'other', Name: 'Outro' }, { WebId: 'estado-01', Name: 'Estado_01' }] };
      }
      if (path === '/enumerationsets/estado-01/enumerationvalues') return { Items: [{ Name: 'Desligado', Value: 0 }, { Name: 'Ligado', Value: 1 }] };
      return {};
    });
    const metricFindQuery = jest.fn(async (query: unknown) => (
      (query as { type?: string }).type === 'dataserver' ? [{ WebId: 'server-filter' }] : []
    ));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource, metricFindQuery });

    await expect(getPiPointDigitalStates({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_ESTADO_01', webId: 'filter-digital-point' }, dataSourceSrv))
      .resolves.toMatchObject({ isDigital: true, states: [{ name: 'Desligado', value: 0 }, { name: 'Ligado', value: 1 }] });
  });

  it('não trata PI Points Float ou String como Digital', async () => {
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      getResource: async (path) => path.includes('float-point') ? { PointType: 'Float32' } : { PointType: 'String' },
    });
    await expect(getPiPointDigitalStates({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'FLOAT', webId: 'float-point' }, dataSourceSrv)).resolves.toEqual({ isDigital: false, states: [] });
    await expect(getPiPointDigitalStates({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TEXT', webId: 'string-point' }, dataSourceSrv)).resolves.toEqual({ isDigital: false, states: [] });
  });

  it('lista Enumeration Sets do Data Server correto, prioriza SYSTEM e preserva a ordem PI restante', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path === '/dataservers/server-pims/enumerationsets') return { Items: [
        { WebId: 'set-a', Name: 'Set A' }, { WebId: 'system', Name: 'SYSTEM' }, { WebId: 'set-b', Name: 'Set B' },
      ] };
      if (path === '/enumerationsets/set-a/enumerationvalues') return { Items: [{ Name: 'Running', Value: 10 }] };
      if (path === '/enumerationsets/system/enumerationvalues') return { Items: [{ Name: 'Shutdown', Value: 248 }] };
      if (path === '/enumerationsets/set-b/enumerationvalues') return { Items: [{ Name: 'Running', Value: 200 }] };
      return {};
    });
    const metricFindQuery = jest.fn(async (query: unknown) => (
      (query as { type?: string }).type === 'dataserver'
        ? [{ WebId: 'other-server', Name: 'OTHER' }, { WebId: 'server-pims', Name: 'pims' }]
        : []
    ));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource, metricFindQuery });
    const binding = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'STATUS' };

    const [first, second] = await Promise.all([getPiDigitalStateSets(binding, dataSourceSrv), getPiDigitalStateSets(binding, dataSourceSrv)]);
    expect(first).toEqual(second);
    expect(first.map((set) => set.name)).toEqual(['SYSTEM', 'Set A', 'Set B']);
    expect(first[1].states[0]).toMatchObject({ name: 'Running', value: 10, setWebId: 'set-a', setName: 'Set A' });
    expect(getResource).toHaveBeenCalledTimes(4);
  });

  it('propaga 403/500 e rejeita resposta inválida da listagem global de Enumeration Sets', async () => {
    const binding = { dataSourceUid: 'pi-default', serverPath: 'pims-denied', pointName: 'STATUS' };
    const metricFindQuery = jest.fn(async () => [{ WebId: 'server-pims', Name: 'pims-denied' }]);
    const denied = Object.assign(new Error('Forbidden'), { status: 403 });
    const deniedSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource: jest.fn().mockRejectedValue(denied) });
    await expect(getPiDigitalStateSets(binding, deniedSrv)).rejects.toThrow('Forbidden');

    const invalidSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource: jest.fn().mockResolvedValue({ Name: 'SYSTEM' }) });
    await expect(getPiDigitalStateSets({ ...binding, serverPath: 'pims-invalid' }, invalidSrv)).rejects.toThrow('Resposta inválida');
  });

  it('aceita apenas PointID inteiro real e nunca converte WebId/GUID em TagNum', async () => {
    const makeSrv = (point: unknown) => makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      getResource: jest.fn(async () => point),
    });
    const binding = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG', webId: 'point' };
    await expect(getPiPointMetadata(binding, makeSrv({ Name: 'TAG', PointID: 67890 }))).resolves.toMatchObject({ pointId: 67890 });
    await expect(getPiPointMetadata({ ...binding, webId: 'guid' }, makeSrv({ Name: 'TAG', Id: 'A0B1-C2D3', WebId: 'A0B1-C2D3' }))).resolves.not.toHaveProperty('pointId');
  });

  it('resolve a Data Source PI padrão pela identidade estável', () => {
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ uid: 'pi-secondary' }), makeDataSource({ uid: 'pi-default', isDefault: true })],
    });

    expect(resolvePiDataSource(dataSourceSrv)).toEqual({
      uid: 'pi-default',
      name: 'PI Principal',
      type: PI_DATASOURCE_TYPE,
    });
    expect(dataSourceSrv.getList).toHaveBeenCalledWith({ type: PI_DATASOURCE_TYPE });
  });

  it('informa conectado quando a verificação da Data Source tem sucesso', async () => {
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })] });

    await expect(checkPiConnection(dataSourceSrv)).resolves.toEqual({
      status: 'connected',
      dataSource: { uid: 'pi-default', name: 'PI Principal', type: PI_DATASOURCE_TYPE },
    });
    expect(dataSourceSrv.get).toHaveBeenCalledWith({ uid: 'pi-default', type: PI_DATASOURCE_TYPE });
  });

  it('informa erro controlado quando a verificação falha', async () => {
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      testDatasource: async () => Promise.reject(new Error('unavailable')),
    });

    await expect(checkPiConnection(dataSourceSrv)).resolves.toEqual({
      status: 'error',
      dataSource: { uid: 'pi-default', name: 'PI Principal', type: PI_DATASOURCE_TYPE },
      diagnostic: 'O teste da fonte PI falhou: unavailable',
    });
  });

  it('informa não configurado sem tentar consultar ou pesquisar tags', async () => {
    const dataSourceSrv = makeDataSourceSrv({});

    await expect(checkPiConnection(dataSourceSrv)).resolves.toEqual({ status: 'not-configured', diagnostic: 'Nenhuma fonte PI está disponível na organização atual do Grafana.' });
    expect(dataSourceSrv.get).not.toHaveBeenCalled();
  });

  it('distingue fontes PI ambíguas e recusas de autenticação sem expor URLs ou segredos', async () => {
    const ambiguous = makeDataSourceSrv({ dataSources: [makeDataSource({ uid: 'pi-a' }), makeDataSource({ uid: 'pi-b' })] });
    await expect(checkPiConnection(ambiguous)).resolves.toMatchObject({ status: 'error', diagnostic: expect.stringContaining('várias fontes PI') });
    const denied = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], testDatasource: async () => Promise.reject(Object.assign(new Error('bad token secret https://pi.internal/path'), { status: 401 })) });
    await expect(checkPiConnection(denied)).resolves.toMatchObject({ status: 'error', diagnostic: expect.stringContaining('autenticação ou permissão (HTTP 401)') });
    await expect(checkPiConnection(denied)).resolves.not.toMatchObject({ diagnostic: expect.stringContaining('secret') });
  });

  it('formata objetos de resposta e remove credenciais/URLs do diagnóstico', async () => {
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      testDatasource: async () => Promise.reject({ status: 503, response: { data: { message: 'Falha token=abc123 em https://pi.internal/path' } } }),
    });
    const result = await checkPiConnection(dataSourceSrv);
    expect(result).toMatchObject({ status: 'error' });
    expect(JSON.stringify(result)).toContain('token=[redigido]');
    expect(JSON.stringify(result)).toContain('[URL]');
    expect(JSON.stringify(result)).not.toContain('abc123');
    expect(JSON.stringify(result)).not.toContain('pi.internal');
  });

  it('não exibe [object Object] para erro desconhecido', async () => {
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], testDatasource: async () => Promise.reject({ status: 500 }) });
    const result = await checkPiConnection(dataSourceSrv);
    expect(JSON.stringify(result)).not.toContain('[object Object]');
    expect(JSON.stringify(result)).toContain('sem detalhes fornecidos pelo datasource');
  });

  it('pesquisa PI Points pelo contrato metricFindQuery e preserva a identidade', async () => {
    const metricFindQuery = jest.fn()
      .mockResolvedValueOnce([{ text: 'pims', WebId: 'server-webid' }])
      .mockResolvedValueOnce([
        {
          text: 'LFI_A268SV_TEMPERATURA_AMBIENTE',
          WebId: 'point-webid',
          Path: '\\\\pims\\LFI_A268SV_TEMPERATURA_AMBIENTE',
          PointType: 'Float32',
          Description: 'Temperatura ambiente',
          EngineeringUnits: '°C',
        },
      ]);
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      metricFindQuery,
    });

    const { searchPiPoints } = await import('../piDataSource');
    await expect(searchPiPoints(' LFI_A268SV_TEMPERATURA_AMBIENTE ', dataSourceSrv)).resolves.toEqual([
      {
        name: 'LFI_A268SV_TEMPERATURA_AMBIENTE',
        webId: 'point-webid',
        path: '\\\\pims\\LFI_A268SV_TEMPERATURA_AMBIENTE',
        pointType: 'Float32',
        description: 'Temperatura ambiente',
        engineeringUnit: '°C',
        dataSourceUid: 'pi-default',
      },
    ]);
    expect(metricFindQuery).toHaveBeenNthCalledWith(1, { type: 'dataserver' }, { isPiPoint: true });
    expect(metricFindQuery).toHaveBeenNthCalledWith(
      2,
      {
        path: '',
        webId: 'server-webid',
        pointName: 'LFI_A268SV_TEMPERATURA_AMBIENTE*',
        type: 'pipoint',
      },
      { isPiPoint: true },
    );
  });

  it('não pesquisa quando o termo está vazio', async () => {
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })] });
    const { searchPiPoints } = await import('../piDataSource');

    await expect(searchPiPoints('   ', dataSourceSrv)).resolves.toEqual([]);
    expect(dataSourceSrv.getList).not.toHaveBeenCalled();
  });

  it('usa a pesquisa avançada do PI Web API com os filtros e normaliza Descriptor', async () => {
    const metricFindQuery = jest.fn().mockResolvedValue([{ text: 'pims', WebId: 'server-webid' }]);
    const getResource = jest.fn(async () => ({ Items: [{
      Name: 'LFS_RB2_MOTOR', WebId: 'motor-id', Path: '\\\\pims\\LFS_RB2_MOTOR',
      Descriptor: 'Motor principal', PointType: 'Float32', EngineeringUnits: 'mm/s',
    }] }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPoints } = await import('../piDataSource');

    await expect(searchPiPoints({ term: 'LFS_RB2', description: 'motor', pointTypes: ['Float32'], engineeringUnits: ['mm/s'] }, dataSourceSrv))
      .resolves.toEqual([expect.objectContaining({ name: 'LFS_RB2_MOTOR', description: 'Motor principal', pointType: 'Float32', engineeringUnit: 'mm/s' })]);
    expect(getResource).toHaveBeenCalledWith(expect.stringContaining('/points/search?'));
    expect(getResource).toHaveBeenCalledWith(expect.stringContaining('dataServerWebId=server-webid'));
    expect(getResource).toHaveBeenCalledWith(expect.stringContaining('query=Tag%3A%3D%22LFS_RB2*%22'));
    expect(getResource).toHaveBeenCalledWith(expect.stringContaining('Descriptor%3A%3D%22*motor*%22'));
  });

  it('enriquece os candidatos do fallback por WebId sem falhar se um metadata falhar', async () => {
    const metricFindQuery = jest.fn()
      .mockResolvedValueOnce([{ text: 'pims', WebId: 'server-webid' }])
      .mockResolvedValueOnce([
        { text: 'TAG_MOTOR', WebId: 'a', Path: '\\\\pims\\TAG_MOTOR' },
        { text: 'TAG_SEM_METADATA', WebId: 'b', Path: '\\\\pims\\TAG_SEM_METADATA' },
      ]);
    const getResource = jest.fn(async (path: string) => {
      if (path.includes('/points/search?')) throw new Error('404');
      if (path === '/points/a') return { Name: 'TAG_MOTOR', WebId: 'a', Descriptor: 'Motor', PointType: 'Float32', EngineeringUnits: 'mm/s' };
      throw new Error('metadata unavailable');
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPoints } = await import('../piDataSource');

    await expect(searchPiPoints({ term: 'TAG', description: 'motor' }, dataSourceSrv)).resolves.toEqual([
      expect.objectContaining({ name: 'TAG_MOTOR', description: 'Motor', pointType: 'Float32', engineeringUnit: 'mm/s' }),
    ]);
    expect(getResource).toHaveBeenCalledWith('/points/a');
    expect(getResource).toHaveBeenCalledWith('/points/b');
  });

  it('usa o fallback por nome quando a pesquisa avançada responde vazia', async () => {
    const metricFindQuery = jest.fn()
      .mockResolvedValueOnce([{ text: 'pims', WebId: 'server-webid' }])
      .mockResolvedValueOnce([{ text: 'LFS_RB2_ARCF_TEMP', WebId: 'point-id', Path: '\\\\pims\\LFS_RB2_ARCF_TEMP' }]);
    const getResource = jest.fn(async (path: string) => {
      if (path.includes('/points/search?')) return { Items: [] };
      return { Name: 'LFS_RB2_ARCF_TEMP', WebId: 'point-id', Descriptor: 'Temperatura do motor', PointType: 'Float32', EngineeringUnits: '°C' };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPoints } = await import('../piDataSource');

    await expect(searchPiPoints({ term: 'LFS_RB2', pointTypes: ['Float32'], engineeringUnits: ['°C'] }, dataSourceSrv))
      .resolves.toEqual([expect.objectContaining({ name: 'LFS_RB2_ARCF_TEMP', pointType: 'Float32', engineeringUnit: '°C' })]);
  });

  it('limita a 1000 e consulta somente o 1001º resultado para detectar truncamento', async () => {
    const metricFindQuery = jest.fn().mockResolvedValue([{ text: 'pims', WebId: 'server-webid' }]);
    const items = Array.from({ length: 1000 }, (_, index) => ({ Name: `LFS_${index}`, WebId: `id-${index}` }));
    const getResource = jest.fn(async (path: string) => path.includes('startIndex=1000')
      ? { Items: [{ Name: 'LFS_1000', WebId: 'id-1000' }] }
      : { Items: items });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPointsWithStatus } = await import('../piDataSource');

    await expect(searchPiPointsWithStatus('LFS', dataSourceSrv)).resolves.toEqual({ results: expect.any(Array), hasMore: true });
    expect(getResource).toHaveBeenCalledTimes(2);
    expect(getResource).toHaveBeenLastCalledWith(expect.stringContaining('maxCount=1'));
  });

  it('não informa truncamento quando existem exatamente 1000 resultados', async () => {
    const metricFindQuery = jest.fn().mockResolvedValue([{ text: 'pims', WebId: 'server-webid' }]);
    const items = Array.from({ length: 1000 }, (_, index) => ({ Name: `TAG_${index}`, WebId: `exact-${index}` }));
    const getResource = jest.fn(async (path: string) => path.includes('startIndex=1000') ? { Items: [] } : { Items: items });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPointsWithStatus } = await import('../piDataSource');

    const response = await searchPiPointsWithStatus('TAG', dataSourceSrv);
    expect(response.results).toHaveLength(1000);
    expect(response.hasMore).toBe(false);
  });

  it('pagina quando o PI Web API limita cada resposta a 100 pontos', async () => {
    const metricFindQuery = jest.fn().mockResolvedValue([{ text: 'pims', WebId: 'server-webid' }]);
    const allItems = Array.from({ length: 1001 }, (_, index) => ({ Name: `LFS_RB2_${index}`, WebId: `paged-${index}` }));
    const getResource = jest.fn(async (path: string) => {
      const params = new URL(path, 'http://pi.local').searchParams;
      const startIndex = Number(params.get('startIndex') ?? 0);
      const requested = Number(params.get('maxCount') ?? 1000);
      const Items = allItems.slice(startIndex, startIndex + Math.min(100, requested));
      return { Items, Total: Items.length, TotalCount: Items.length };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPointsWithStatus } = await import('../piDataSource');

    const response = await searchPiPointsWithStatus('LFS_RB2', dataSourceSrv);
    expect(response.results).toHaveLength(1000);
    expect(response.hasMore).toBe(true);
    expect(getResource).toHaveBeenCalledTimes(11);
  });

  it('ignora o limite fixo de 100 do metricFindQuery usando o endpoint legado do Data Server', async () => {
    const metricFindQuery = jest.fn().mockResolvedValue([{ text: 'pims', WebId: 'server-webid' }]);
    const allItems = Array.from({ length: 1001 }, (_, index) => ({
      Name: `LFS_RB2_${index}`,
      WebId: `legacy-${index}`,
      Descriptor: `Ponto ${index}`,
      PointType: 'Float32',
    }));
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/points/search?')) throw new Error('404');
      const params = new URL(path, 'http://pi.local').searchParams;
      const startIndex = Number(params.get('startIndex') ?? 0);
      const requested = Number(params.get('maxCount') ?? 1000);
      return { Items: allItems.slice(startIndex, startIndex + Math.min(100, requested)) };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPointsWithStatus } = await import('../piDataSource');

    const response = await searchPiPointsWithStatus('LFS_RB2*', dataSourceSrv);
    expect(response.results).toHaveLength(1000);
    expect(response.hasMore).toBe(true);
    expect(metricFindQuery).toHaveBeenCalledTimes(1);
    expect(getResource).toHaveBeenCalledWith(expect.stringContaining('/dataservers/server-webid/points?'));
  });

  it('não monta consulta de pontos quando o datasource retorna WebId sentinela', async () => {
    const metricFindQuery = jest.fn().mockResolvedValue([{ text: 'pims', value: ' undefined ' }]);
    const getResource = jest.fn();
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], metricFindQuery, getResource });
    const { searchPiPointsWithStatus } = await import('../piDataSource');

    await expect(searchPiPointsWithStatus('TAG*', dataSourceSrv)).resolves.toEqual({ results: [], hasMore: false });
    expect(getResource).not.toHaveBeenCalled();
    expect(metricFindQuery).toHaveBeenCalledTimes(1);
  });

  it('consulta o valor atual pela query de PI Point e normaliza o DataFrame', async () => {
    const query = jest.fn(async (_request: unknown) => ({
      data: [{
        fields: [
          { name: 'Time', values: ['2026-08-06T12:00:00.000Z'] },
          { name: 'LFI_A268SV_TEMPERATURA_AMBIENTE', values: [23.48] },
        ],
      }],
    }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });

    const { getPiPointCurrentValue } = await import('../piDataSource');
    await expect(getPiPointCurrentValue({
      dataSourceUid: 'pi-default',
      serverPath: 'pims',
      pointName: 'LFI_A268SV_TEMPERATURA_AMBIENTE',
    }, dataSourceSrv)).resolves.toEqual({
      value: 23.48,
      timestamp: '2026-08-06T12:00:00.000Z',
    });

    const request = query.mock.calls[0][0] as {
      targets: Array<Record<string, unknown>>;
      startTime: number;
      endTime: number;
      maxDataPoints: number;
    };
    expect(request.targets[0]).toMatchObject({
      target: 'pims;LFI_A268SV_TEMPERATURA_AMBIENTE',
      isPiPoint: true,
      useLastValue: { enable: true },
      digitalStates: { enable: true },
    });
    expect(request.targets[0]).not.toHaveProperty('recordedValues.enable', true);
    expect(request.endTime - request.startTime).toBe(60 * 1000);
    expect(request.maxDataPoints).toBe(1);
    expect(dataSourceSrv.get).toHaveBeenCalledWith({ uid: 'pi-default', type: PI_DATASOURCE_TYPE });
  });

  it('preserva zero, timestamp numérico e campos de qualidade disponíveis', async () => {
    const timestamp = Date.parse('2026-08-06T12:00:00.000Z');
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query: async () => ({
        data: [{
          refId: 'A',
          fields: [
            { name: 'Time', values: [timestamp] },
            { name: 'Good', values: [true] },
            { name: 'TAG_ZERO', values: [0] },
            { name: 'Questionable', values: [false] },
          ],
        }],
      }),
    });
    const { getPiPointCurrentValue } = await import('../piDataSource');

    await expect(getPiPointCurrentValue({
      dataSourceUid: 'pi-default',
      serverPath: 'pims',
      pointName: 'TAG_ZERO',
    }, dataSourceSrv)).resolves.toEqual({
      value: 0,
      timestamp: '2026-08-06T12:00:00.000Z',
      quality: { Good: true, Questionable: false },
    });
  });

  it('rejeita de forma controlada instância incompatível resolvida pelo UID', async () => {
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      instanceType: 'other-datasource',
    });
    const { getPiPointCurrentValue } = await import('../piDataSource');

    await expect(getPiPointCurrentValue({
      dataSourceUid: 'pi-default',
      serverPath: 'pims',
      pointName: 'TAG_A',
    }, dataSourceSrv)).rejects.toThrow('não é compatível com OSIsoft-PI');
  });

  it('preserva estado digital/textual e transforma respostas vazias ou com erro em falha controlada', async () => {
    const textQuery = jest.fn(async () => ({
      data: [{ fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'State', values: ['Running'] }] }],
    }));
    const textDataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query: textQuery,
    });
    const { getPiPointCurrentValue } = await import('../piDataSource');
    await expect(getPiPointCurrentValue({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'State' }, textDataSourceSrv))
      .resolves.toEqual({ value: 'Running', timestamp: '2026-08-06T12:00:00.000Z' });

    const emptyDataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query: async () => ({ data: [{ fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'State', values: [null] }] }] }),
    });
    await expect(getPiPointCurrentValue({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'State' }, emptyDataSourceSrv))
      .rejects.toThrow('sem valor atual');

    const errorDataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query: async () => ({ data: [], error: { message: 'backend unavailable' } }),
    });
    await expect(getPiPointCurrentValue({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'State' }, errorDataSourceSrv))
      .rejects.toThrow('backend unavailable');
  });

  it('agrupa targets do mesmo UID, usa refId estável e associa cada DataFrame ao binding', async () => {
    const query = jest.fn(async (_request: unknown) => ({
      data: [
        { refId: 'B', fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'TAG_B', values: ['Running'] }] },
        { refId: 'A', fields: [{ name: 'Time', values: ['2026-08-06T12:00:01.000Z'] }, { name: 'TAG_A', values: [10.2] }] },
      ],
    }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });

    const { getPiPointsCurrentValues } = await import('../piDataSource');
    const tagA = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' };
    const tagB = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_B' };
    const results = await getPiPointsCurrentValues([tagB, tagA, tagA], dataSourceSrv);

    expect(query).toHaveBeenCalledTimes(1);
    const request = query.mock.calls[0][0] as { targets: Array<Record<string, unknown>> };
    expect(request.targets).toEqual([
      expect.objectContaining({ refId: 'A', target: 'pims;TAG_A' }),
      expect.objectContaining({ refId: 'B', target: 'pims;TAG_B' }),
    ]);
    expect(results['pi-default\u0000pims\u0000TAG_A']).toEqual({
      status: 'success',
      value: { value: 10.2, timestamp: '2026-08-06T12:00:01.000Z' },
    });
    expect(results['pi-default\u0000pims\u0000TAG_B']).toEqual({
      status: 'success',
      value: { value: 'Running', timestamp: '2026-08-06T12:00:00.000Z' },
    });
    expect(request.targets[0]).toMatchObject({
      useLastValue: { enable: true },
      digitalStates: { enable: true },
      recordedValues: { enable: false },
      interpolate: { enable: false },
    });
  });

  it('mantém respostas parciais independentes quando um target não retorna frame', async () => {
    const query = jest.fn(async (request: unknown) => {
      const target = (request as { targets?: Array<{ target?: string }> }).targets?.[0]?.target;
      return target?.endsWith(';TAG_B')
        ? { data: [] }
        : { data: [{ refId: 'A', fields: [{ name: 'TAG_A', values: [10.2] }] }] };
    });
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const { getPiPointsCurrentValues } = await import('../piDataSource');
    const results = await getPiPointsCurrentValues([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_B' },
    ], dataSourceSrv);

    expect(results['pi-default\u0000pims\u0000TAG_A']).toMatchObject({ status: 'success' });
    expect(results['pi-default\u0000pims\u0000TAG_B']).toMatchObject({
      status: 'error',
      error: expect.any(Error),
    });
  });

  it('isola tags válidas quando o datasource rejeita o lote inteiro', async () => {
    const query = jest.fn(async (request: unknown) => {
      const targets = (request as { targets?: Array<{ target?: string }> }).targets ?? [];
      if (targets.length > 1) {
        throw new Error('Uma tag do lote é inválida');
      }
      const target = targets[0]?.target;
      if (target?.endsWith(';TAG_BAD')) {
        throw new Error('TAG_BAD não disponível');
      }
      return { data: [{ refId: 'A', fields: [{ name: 'TAG_OK', values: [10.2] }] }] };
    });
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const { getPiPointsCurrentValues } = await import('../piDataSource');
    const results = await getPiPointsCurrentValues([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_OK' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_BAD' },
    ], dataSourceSrv);

    expect(results['pi-default\u0000pims\u0000TAG_OK']).toMatchObject({
      status: 'success',
      value: { value: 10.2 },
    });
    expect(results['pi-default\u0000pims\u0000TAG_BAD']).toMatchObject({
      status: 'error',
      error: expect.any(Error),
    });
  });

  it('repete todos os bindings quando o datasource responde sem frames para o lote', async () => {
    const query = jest.fn(async (request: unknown) => {
      const targets = (request as { targets?: Array<{ target?: string }> }).targets ?? [];
      if (targets.length > 1) {
        return { data: [], error: { message: 'Uma tag do lote falhou' } };
      }
      return targets[0]?.target?.endsWith(';TAG_OK')
        ? { data: [{ refId: 'A', fields: [{ name: 'TAG_OK', values: [10.2] }] }] }
        : { data: [] };
    });
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const { getPiPointsCurrentValues } = await import('../piDataSource');
    const results = await getPiPointsCurrentValues([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_OK' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_BAD' },
    ], dataSourceSrv);

    expect(results['pi-default\u0000pims\u0000TAG_OK']).toMatchObject({
      status: 'success',
      value: { value: 10.2 },
    });
    expect(results['pi-default\u0000pims\u0000TAG_BAD']).toMatchObject({
      status: 'error',
      error: expect.any(Error),
    });
  });

  it('associa frames posicionais quando o datasource omite refIds e nomes das tags', async () => {
    const query = jest.fn(async () => ({
      data: [
        { fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'Value', values: [10.2] }] },
        { fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'Value', values: [20.4] }] },
      ],
    }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const { getPiPointsCurrentValues } = await import('../piDataSource');
    const results = await getPiPointsCurrentValues([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_B' },
    ], dataSourceSrv);

    expect(results['pi-default\u0000pims\u0000TAG_A']).toEqual(expect.objectContaining({
      status: 'success',
      value: expect.objectContaining({ value: 10.2 }),
    }));
    expect(results['pi-default\u0000pims\u0000TAG_B']).toEqual(expect.objectContaining({
      status: 'success',
      value: expect.objectContaining({ value: 20.4 }),
    }));
  });

  it('consulta histórico numérico com Plot e normaliza Time/Value', async () => {
    const query = jest.fn(async (_request: unknown) => ({
      data: [{
        refId: 'A',
        fields: [
          { name: 'Time', values: ['2026-08-06T12:00:02.000Z', '2026-08-06T12:00:01.000Z'] },
          { name: 'SINUSOID', values: [3.5, -1.25] },
        ],
      }],
    }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-08-06T12:00:02.000Z'));

    const { getPiTrendHistory } = await import('../piDataSource');
    await expect(getPiTrendHistory({
      dataSourceUid: 'pi-default',
      serverPath: 'pims',
      pointName: 'SINUSOID',
    }, dataSourceSrv)).resolves.toEqual({
      pointName: 'SINUSOID',
      points: [
        { time: Date.parse('2026-08-06T12:00:01.000Z'), value: -1.25 },
        { time: Date.parse('2026-08-06T12:00:02.000Z'), value: 3.5 },
      ],
      historicalValues: [
        { timestamp: Date.parse('2026-08-06T12:00:01.000Z'), value: -1.25 },
        { timestamp: Date.parse('2026-08-06T12:00:02.000Z'), value: 3.5 },
      ],
    });

    const request = query.mock.calls[0][0] as { targets: Array<Record<string, unknown>>; startTime: number; endTime: number; range: unknown };
    expect(request.targets[0]).toMatchObject({
      refId: 'A',
      target: 'pims;SINUSOID',
      useLastValue: { enable: false },
      recordedValues: { enable: false, boundaryType: 'Inside' },
      interpolate: { enable: false },
      digitalStates: { enable: true },
    });
    expect(request.endTime - request.startTime).toBe(60 * 60 * 1000);
    expect(request.range).toBeDefined();
    nowSpy.mockRestore();
  });

  it('agrupa histórico por UID, deduplica e associa frames por refId', async () => {
    const query = jest.fn(async (_request: unknown) => ({
      data: [
        { refId: 'B', fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'TAG_B', values: [2] }] },
        { refId: 'A', fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'TAG_A', values: [1] }] },
      ],
    }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const { getPiTrendsHistory } = await import('../piDataSource');
    const tagA = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' };
    const tagB = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_B' };
    const results = await getPiTrendsHistory([tagB, tagA, tagA], dataSourceSrv);

    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatchObject({
      targets: [
        expect.objectContaining({ refId: 'A', target: 'pims;TAG_A' }),
        expect.objectContaining({ refId: 'B', target: 'pims;TAG_B' }),
      ],
    });
    expect(results['pi-default\u0000pims\u0000TAG_A']).toMatchObject({ status: 'success', series: { points: [{ value: 1 }] } });
    expect(results['pi-default\u0000pims\u0000TAG_B']).toMatchObject({ status: 'success', series: { points: [{ value: 2 }] } });
  });

  it('associa histórico quando o datasource omite refIds e devolve o nome da tag', async () => {
    const query = jest.fn(async () => ({
      data: [
        { name: 'pims;TAG_B', fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'TAG_B', values: [2] }] },
        { name: 'pims;TAG_A', fields: [{ name: 'Time', values: ['2026-08-06T12:00:00.000Z'] }, { name: 'TAG_A', values: [1] }] },
      ],
    }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const { getPiTrendsHistory } = await import('../piDataSource');

    const results = await getPiTrendsHistory([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_B' },
    ], dataSourceSrv);

    expect(results['pi-default\u0000pims\u0000TAG_A']).toMatchObject({ status: 'success', series: { points: [{ value: 1 }] } });
    expect(results['pi-default\u0000pims\u0000TAG_B']).toMatchObject({ status: 'success', series: { points: [{ value: 2 }] } });
  });

  it('separa o histórico por Data Server para uma origem lenta não bloquear as demais', async () => {
    const query = jest.fn(async (request: unknown) => {
      const targets = (request as { targets: Array<{ refId: string; target: string }> }).targets;
      return {
        data: targets.map(({ refId, target }) => {
          const pointName = target.split(';')[1];
          return {
            refId,
            fields: [
              { name: 'Time', values: ['2026-08-06T12:00:00.000Z'] },
              { name: pointName, values: [1] },
            ],
          };
        }),
      };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const { getPiTrendsHistory } = await import('../piDataSource');

    const results = await getPiTrendsHistory([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' },
      { dataSourceUid: 'pi-default', serverPath: 'SRVPIMS5', pointName: 'TAG_B' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_C' },
    ], dataSourceSrv);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.map(([request]) => (
      (request as unknown as { targets: Array<{ target: string }> }).targets.map(({ target }) => target)
    ))).toEqual([
      ['pims;TAG_A', 'pims;TAG_C'],
      ['SRVPIMS5;TAG_B'],
    ]);
    expect(Object.values(results).every((result) => result.status === 'success')).toBe(true);
  });

  it('isola tags históricas válidas quando o datasource rejeita o lote inteiro', async () => {
    const query = jest.fn(async (request: unknown) => {
      const targets = (request as { targets: Array<{ refId: string; target: string }> }).targets;
      if (targets.length > 1) {
        throw new Error('Uma tag histórica do lote é inválida');
      }
      const target = targets[0];
      const pointName = target.target.split(';')[1];
      return {
        data: [{
          refId: target.refId,
          fields: [
            { name: 'Time', values: ['2026-08-06T12:00:00.000Z'] },
            { name: pointName, values: [1] },
          ],
        }],
      };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const { getPiTrendsHistory } = await import('../piDataSource');

    const results = await getPiTrendsHistory([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_B' },
    ], dataSourceSrv);

    expect(results['pi-default\u0000pims\u0000TAG_A']).toMatchObject({ status: 'success' });
    expect(results['pi-default\u0000pims\u0000TAG_B']).toMatchObject({ status: 'success' });
    expect(query).toHaveBeenCalledTimes(3);
  });

  it('envia vinte tags em uma consulta com refIds exclusivos e prévia limitada', async () => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const bindings = Array.from({ length: 20 }, (_, index) => ({
      dataSourceUid: 'pi-default',
      serverPath: 'pims',
      pointName: `TAG_${index + 1}`,
    }));
    const { getPiTrendsPreviewForRange } = await import('../piDataSource');

    await getPiTrendsPreviewForRange(
      bindings,
      { from: 1_000, to: 2_000 },
      dataSourceSrv,
      { maxDataPoints: 250 },
    );

    expect(query).toHaveBeenCalledTimes(1);
    const request = query.mock.calls[0][0] as {
      maxDataPoints: number;
      targets: Array<{ refId: string; target: string }>;
    };
    expect(request.maxDataPoints).toBe(250);
    expect(request.targets).toHaveLength(20);
    expect(new Set(request.targets.map(({ refId }) => refId)).size).toBe(20);
    expect(request.targets.every((target) => target.target.startsWith('pims;TAG_'))).toBe(true);
  });

  it('mantém até sessenta valores atuais por lote e preserva refIds únicos', async () => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const bindings = Array.from({ length: 61 }, (_, index) => ({
      dataSourceUid: 'pi-default',
      serverPath: 'pims',
      pointName: `TAG_${index + 1}`,
    }));
    const { getPiPointsCurrentValues } = await import('../piDataSource');

    await getPiPointsCurrentValues(bindings, dataSourceSrv);

    expect(query).toHaveBeenCalledTimes(2);
    const targetBatches = query.mock.calls.map(([request]) => (
      request as unknown as { targets: Array<{ refId: string }> }
    ).targets);
    expect(targetBatches.map((targets) => targets.length)).toEqual([60, 1]);
    expect(targetBatches.every((targets) => new Set(targets.map(({ refId }) => refId)).size === targets.length)).toBe(true);
  });

  it('separa Current Values por Data Server dentro do mesmo datasource', async () => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const { getPiPointsCurrentValues } = await import('../piDataSource');

    await getPiPointsCurrentValues([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'TAG_A' },
      { dataSourceUid: 'pi-default', serverPath: 'SRVPIMS5', pointName: 'TAG_B' },
    ], dataSourceSrv);

    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.map(([request]) => (
      (request as unknown as { targets: Array<{ target: string }> }).targets.map(({ target }) => target)
    ))).toEqual([
      ['pims;TAG_A'],
      ['SRVPIMS5;TAG_B'],
    ]);
  });

  it('limita a três lotes de Current Value em paralelo', async () => {
    const resolvers: Array<(response: { data: unknown[] }) => void> = [];
    const query = jest.fn(() => new Promise<{ data: unknown[] }>((resolve) => resolvers.push(resolve)));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const bindings = Array.from({ length: 121 }, (_, index) => ({
      dataSourceUid: 'pi-default',
      serverPath: 'pims',
      pointName: `TAG_${index + 1}`,
    }));
    const { getPiPointsCurrentValues } = await import('../piDataSource');

    const result = getPiPointsCurrentValues(bindings, dataSourceSrv);
    await Promise.resolve();
    await Promise.resolve();
    expect(query).toHaveBeenCalledTimes(3);

    resolvers[0]?.({ data: [] });
    for (let index = 0; index < 6; index += 1) {
      await Promise.resolve();
    }
    expect(query).toHaveBeenCalledTimes(3);
    resolvers[1]?.({ data: [] });
    resolvers[2]?.({ data: [] });
    await result;
  });

  it('envia o intervalo explícito da barra de tempo na consulta histórica', async () => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const from = Date.parse('2026-08-05T12:00:00.000Z');
    const to = Date.parse('2026-08-07T12:00:00.000Z');
    const { getPiTrendsHistoryForRange } = await import('../piDataSource');

    await getPiTrendsHistoryForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
    ], { from, to }, dataSourceSrv);

    expect(query.mock.calls[0][0]).toMatchObject({
      startTime: from,
      endTime: to,
      maxDataPoints: 360,
      targets: [expect.objectContaining({
        recordedValues: { enable: false, boundaryType: 'Inside' },
        interpolate: { enable: false },
        summary: { enable: false, types: [] },
        useLastValue: { enable: false },
      })],
    });
    expect((query.mock.calls[0][0] as { range: { from: { valueOf: () => number }; to: { valueOf: () => number } } }).range.from.valueOf()).toBe(from);
    expect((query.mock.calls[0][0] as { range: { from: { valueOf: () => number }; to: { valueOf: () => number } } }).range.to.valueOf()).toBe(to);
  });

  it('consulta StreamSets Plot pelo proxy do datasource usando o WebID da tag', async () => {
    const getResource = jest.fn(async () => ({
      Items: [{ WebId: 'point/webid', Items: [
        { Timestamp: '2026-08-05T12:00:00.000Z', Value: 10 },
        { Timestamp: '2026-08-05T12:05:00.000Z', Value: 20 },
      ] }],
    }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      getResource,
    });
    const from = Date.parse('2026-08-05T12:00:00.000Z');
    const to = Date.parse('2026-08-05T13:00:00.000Z');
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');

    await expect(getPiTrendsPlotDataForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID', webId: 'point/webid' },
    ], { from, to }, dataSourceSrv, { maxDataPoints: 500 })).resolves.toEqual({
      'pi-default\u0000pims\u0000SINUSOID': {
        status: 'success',
        series: {
          pointName: 'SINUSOID',
          points: [{ time: from, value: 10 }, { time: from + 5 * 60 * 1000, value: 20 }],
        },
      },
    });
    expect(getResource).toHaveBeenCalledWith(
      '/streamsets/plot?webId=point%2Fwebid&startTime=2026-08-05T12%3A00%3A00.000Z&endTime=2026-08-05T13%3A00%3A00.000Z&intervals=333&selectedFields=Items.WebId%3BItems.Items.Timestamp%3BItems.Items.Value',
    );
  });

  it('preserva o nome de valores estruturados retornados pelo PlotData como estado', async () => {
    const getResource = jest.fn(async () => ({
      Items: [{ WebId: 'state-webid', Items: [
        { Timestamp: '2026-08-05T12:00:00.000Z', Value: { Name: 'RJNTB', Value: 1, IsSystem: false } },
        { Timestamp: '2026-08-05T12:05:00.000Z', Value: { Name: 'P989H', Value: 2, IsSystem: false } },
      ] }],
    }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      getResource,
    });
    const from = Date.parse('2026-08-05T12:00:00.000Z');
    const to = Date.parse('2026-08-05T13:00:00.000Z');
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');

    await expect(getPiTrendsPlotDataForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'CODIGO_UM', webId: 'state-webid' },
    ], { from, to }, dataSourceSrv)).resolves.toEqual({
      'pi-default\u0000pims\u0000CODIGO_UM': {
        status: 'success',
        series: {
          pointName: 'CODIGO_UM',
          points: [],
          states: [{ time: from, value: 'RJNTB' }, { time: from + 5 * 60 * 1000, value: 'P989H' }],
        },
      },
    });
  });

  it('agrupa 30 tags em dois StreamSets e mapeia respostas fora de ordem por WebId', async () => {
    const bindings = Array.from({ length: 30 }, (_, index) => ({
      dataSourceUid: 'pi-default', serverPath: 'pims', pointName: `TAG_${index}`, webId: `webid-${index}`,
    }));
    const getResource = jest.fn(async (path: string) => {
      const webIds = new URLSearchParams(path.split('?')[1]).getAll('webId');
      return { Items: [...webIds].reverse().map((webId) => ({
        WebId: webId,
        Items: [{ Timestamp: '2026-08-05T12:00:00.000Z', Value: Number(webId.split('-')[1]) }],
      })) };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const from = Date.parse('2026-08-05T12:00:00.000Z');
    const to = Date.parse('2026-08-05T13:00:00.000Z');
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');

    const result = await getPiTrendsPlotDataForRange(bindings, { from, to }, dataSourceSrv);

    expect(getResource).toHaveBeenCalledTimes(2);
    expect(getResource.mock.calls.every(([path]) => path.startsWith('/streamsets/plot?'))).toBe(true);
    expect(result['pi-default\u0000pims\u0000TAG_0']).toMatchObject({ status: 'success', series: { points: [{ value: 0 }] } });
    expect(result['pi-default\u0000pims\u0000TAG_29']).toMatchObject({ status: 'success', series: { points: [{ value: 29 }] } });
  });

  it.each([[1, 1], [10, 1], [30, 2], [50, 3]])(
    'reduz %s tags numéricas para %s request(s) StreamSets',
    async (tagCount, expectedRequests) => {
      const bindings = Array.from({ length: tagCount }, (_, index) => ({
        dataSourceUid: 'pi-default', serverPath: 'pims', pointName: `COUNT_${index}`, webId: `count-webid-${index}`,
      }));
      const getResource = jest.fn(async (path: string) => ({
        Items: new URLSearchParams(path.split('?')[1]).getAll('webId').map((webId) => ({ WebId: webId, Items: [] })),
      }));
      const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
      const { getPiTrendsPlotDataForRange } = await import('../piDataSource');

      await getPiTrendsPlotDataForRange(bindings, {
        from: Date.parse('2026-08-05T12:00:00Z'), to: Date.parse('2026-08-05T13:00:00Z'),
      }, dataSourceSrv);

      expect(getResource).toHaveBeenCalledTimes(expectedRequests);
    },
  );

  it('faz fallback individual somente para a série ausente de uma resposta parcial', async () => {
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/streamsets/plot')) {
        return { Items: [{ WebId: 'webid-a', Items: [{ Timestamp: '2026-08-05T12:00:00.000Z', Value: 1 }] }] };
      }
      return { Items: [{ Timestamp: '2026-08-05T12:00:00.000Z', Value: 2 }] };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');

    const result = await getPiTrendsPlotDataForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'A', webId: 'webid-a' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'B', webId: 'webid-b' },
    ], { from: Date.parse('2026-08-05T12:00:00Z'), to: Date.parse('2026-08-05T13:00:00Z') }, dataSourceSrv);

    expect(getResource).toHaveBeenCalledTimes(2);
    expect(getResource.mock.calls[1][0]).toContain('/streams/webid-b/plot?');
    expect(getResource.mock.calls.some(([path]) => path.includes('/streams/webid-a/'))).toBe(false);
    expect(Object.values(result).every((item) => item.status === 'success')).toBe(true);
  });

  it.each([404, 405, 501])('faz fallback para Plot individual quando StreamSets retorna %s', async (status) => {
    const getResource = jest.fn(async (path: string) => {
      if (path.startsWith('/streamsets/plot')) {
        throw Object.assign(new Error('unsupported'), { status });
      }
      return { Items: [{ Timestamp: '2026-08-05T12:00:00.000Z', Value: 3 }] };
    });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');
    const result = await getPiTrendsPlotDataForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'A', webId: 'webid-a' },
    ], { from: Date.parse('2026-08-05T12:00:00Z'), to: Date.parse('2026-08-05T13:00:00Z') }, dataSourceSrv);

    expect(getResource.mock.calls.map(([path]) => path.split('?')[0])).toEqual(['/streamsets/plot', '/streams/webid-a/plot']);
    expect(result['pi-default\u0000pims\u0000A'].status).toBe('success');
  });

  it('faz fallback individual quando StreamSets excede o timeout', async () => {
    jest.useFakeTimers();
    try {
      const getResource = jest.fn((path: string) => path.startsWith('/streamsets/plot')
        ? new Promise<unknown>(() => undefined)
        : Promise.resolve({ Items: [{ Timestamp: '2026-08-05T12:00:00.000Z', Value: 3 }] }));
      const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
      const { getPiTrendsPlotDataForRange } = await import('../piDataSource');
      const request = getPiTrendsPlotDataForRange([
        { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'A', webId: 'webid-a' },
      ], { from: Date.parse('2026-08-05T12:00:00Z'), to: Date.parse('2026-08-05T13:00:00Z') }, dataSourceSrv);

      await jest.advanceTimersByTimeAsync(10_000);
      await expect(request).resolves.toMatchObject({
        'pi-default\u0000pims\u0000A': { status: 'success' },
      });
      expect(getResource.mock.calls.map(([path]) => path.split('?')[0])).toEqual(['/streamsets/plot', '/streams/webid-a/plot']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('faz fallback individual para resposta StreamSets inválida e mantém erro local para tag sem WebId', async () => {
    const getResource = jest.fn(async (path: string) => path.startsWith('/streamsets/plot')
      ? { unexpected: true }
      : { Items: [{ Timestamp: '2026-08-05T12:00:00.000Z', Value: 4 }] });
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');
    const result = await getPiTrendsPlotDataForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'A', webId: 'webid-a' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'NO_WEBID' },
    ], { from: Date.parse('2026-08-05T12:00:00Z'), to: Date.parse('2026-08-05T13:00:00Z') }, dataSourceSrv);

    expect(getResource).toHaveBeenCalledTimes(2);
    expect(result['pi-default\u0000pims\u0000A'].status).toBe('success');
    expect(result['pi-default\u0000pims\u0000NO_WEBID']).toMatchObject({ status: 'error' });
  });

  it('deduplica StreamSets simultâneo e limita intervals à resolução visual', async () => {
    let release: ((value: unknown) => void) | undefined;
    const response = new Promise<unknown>((resolve) => { release = resolve; });
    const getResource = jest.fn((_path: string) => response);
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const binding = { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'A', webId: 'webid-a' };
    const range = { from: Date.parse('2026-08-05T12:00:00Z'), to: Date.parse('2026-08-05T13:00:00Z') };
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');

    const first = getPiTrendsPlotDataForRange([binding], range, dataSourceSrv, { maxDataPoints: 99_999 });
    const second = getPiTrendsPlotDataForRange([binding], range, dataSourceSrv, { maxDataPoints: 99_999 });
    // Resolve the datasource lookup and query limiter before asserting the
    // shared request has started.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(getResource).toHaveBeenCalledTimes(1);
    expect(getResource.mock.calls[0][0]).toContain('intervals=1333');
    release?.({ Items: [{ WebId: 'webid-a', Items: [] }] });
    await Promise.all([first, second]);
  });

  it('mantém resolução Plot conservadora para uma largura visual pequena', async () => {
    const getResource = jest.fn(async (_path: string) => ({ Items: [{ WebId: 'webid-a', Items: [] }] }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], getResource });
    const { getPiTrendsPlotDataForRange } = await import('../piDataSource');
    await getPiTrendsPlotDataForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'A', webId: 'webid-a' },
    ], { from: Date.parse('2026-08-05T12:00:00Z'), to: Date.parse('2026-08-05T13:00:00Z') }, dataSourceSrv, { maxDataPoints: 1 });

    expect(getResource.mock.calls[0][0]).toContain('intervals=67');
  });

  it('usa interpolação adaptativa limitada pela resolução visual na prévia rápida do Trend', async () => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const to = Date.parse('2026-08-07T12:00:00.000Z');
    const from = to - 8 * 60 * 60 * 1000;
    const { getPiTrendsPreviewForRange } = await import('../piDataSource');

    await getPiTrendsPreviewForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
    ], { from, to }, dataSourceSrv);

    expect(query.mock.calls[0][0]).toMatchObject({
      startTime: from,
      endTime: to,
      targets: [expect.objectContaining({
        interpolate: { enable: true, interval: '81s' },
        recordedValues: { enable: false, boundaryType: 'Inside' },
      })],
    });
  });

  it('aplica teto seguro à resolução refinada solicitada', async () => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query,
    });
    const to = Date.parse('2026-08-07T12:00:00.000Z');
    const from = to - 8 * 60 * 60 * 1000;
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');

    await getPiTrendsRecordedHistoryForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
    ], { from, to }, dataSourceSrv, { maxDataPoints: 6_000 });

    expect(query.mock.calls[0][0]).toMatchObject({
      startTime: from,
      endTime: to,
      maxDataPoints: 2_000,
      targets: [expect.objectContaining({
        interpolate: { enable: false },
        recordedValues: { enable: true, maxNumber: 2_000, boundaryType: 'Inside' },
      })],
    });
  });

  it('solicita valores externos somente quando o consumidor precisa manter estados nas bordas', async () => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');

    await getPiTrendsRecordedHistoryForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'STATUS' },
    ], { from: 1_000, to: 2_000 }, dataSourceSrv, { includeOutside: true });

    expect(query.mock.calls[0][0]).toMatchObject({
      targets: [expect.objectContaining({
        recordedValues: expect.objectContaining({ boundaryType: 'Outside' }),
      })],
    });
  });

  it('executa fallback gravado quando o datasource resolve a consulta com erro HTTP', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce({
        data: [],
        error: {
          status: 500,
          message: 'Internal Server Error',
          data: { message: 'boundaryType is not supported' },
        },
      })
      .mockResolvedValueOnce({
        data: [{
          refId: 'A',
          fields: [
            { name: 'Time', values: ['2026-08-07T11:00:00.000Z'] },
            { name: 'SINUSOID', values: [10] },
          ],
        }],
      });
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const infoLog = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const from = Date.parse('2026-08-07T11:00:00.000Z');
    const to = Date.parse('2026-08-07T12:00:00.000Z');
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');

    try {
      await expect(getPiTrendsRecordedHistoryForRange([
        { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
      ], { from, to }, dataSourceSrv)).resolves.toEqual({
        'pi-default\u0000pims\u0000SINUSOID': {
          status: 'success',
          series: {
            pointName: 'SINUSOID',
            points: [{ time: from, value: 10 }],
            historicalValues: [{ timestamp: from, value: 10, origin: 'recorded' }],
          },
        },
      });

      expect(query).toHaveBeenCalledTimes(2);
      const normalRequest = query.mock.calls[0][0] as any;
      const fallbackRequest = query.mock.calls[1][0] as any;
      expect(normalRequest.requestId).not.toBe(fallbackRequest.requestId);
      expect(normalRequest.targets[0].recordedValues.boundaryType).toBe('Inside');
      expect(fallbackRequest.targets[0].recordedValues.boundaryType).toBeUndefined();
      expect(fallbackRequest.targets[0].digitalStates.enable).toBe(false);
      expect(errorLog).toHaveBeenCalledWith('[PI QUERY ERROR]', expect.objectContaining({
        status: 500,
        responseBody: { message: 'boundaryType is not supported' },
        message: 'Internal Server Error',
      }));
      expect(infoLog).not.toHaveBeenCalledWith('[FALLBACK PI QUERY]', expect.anything());
      expect(infoLog).not.toHaveBeenCalledWith('[FALLBACK PI QUERY RESPONSE]', expect.anything());
    } finally {
      errorLog.mockRestore();
      infoLog.mockRestore();
    }
  });

  it('não executa fallback quando a consulta gravada retorna HTTP 200 sem dados', async () => {
    const query = jest.fn(async () => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');

    const result = await getPiTrendsRecordedHistoryForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
    ], { from: 1_000, to: 2_000 }, dataSourceSrv);

    expect(query).toHaveBeenCalledTimes(1);
    expect(result['pi-default\u0000pims\u0000SINUSOID']).toMatchObject({ status: 'success', series: { points: [] } });
  });

  it('executa apenas um fallback quando a resposta da consulta gravada é inválida', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ data: [] });
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const infoLog = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');

    try {
      const result = await getPiTrendsRecordedHistoryForRange([
        { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
      ], { from: 1_000, to: 2_000 }, dataSourceSrv);

      expect(query).toHaveBeenCalledTimes(2);
      expect(result['pi-default\u0000pims\u0000SINUSOID']).toMatchObject({ status: 'success', series: { points: [] } });
      expect(errorLog).toHaveBeenCalledWith('[PI QUERY ERROR]', expect.objectContaining({
        message: 'Resposta histórica inválida: campo data ausente',
      }));
      expect(infoLog).not.toHaveBeenCalledWith('[FALLBACK PI QUERY RESPONSE]', expect.anything());
    } finally {
      errorLog.mockRestore();
      infoLog.mockRestore();
    }
  });

  it.each([
    { data: [], error: { status: 500, message: 'Internal Server Error' } },
    { data: [], status: 400, message: 'Bad Request' },
    undefined,
    { data: {} },
    { data: [{ fields: [] }] },
  ])('valida resposta emitida e fallback inválido sem repetir o lote: %j', async (response) => {
    const query = jest.fn().mockReturnValueOnce(of(response)).mockReturnValue(of({ data: [], error: { status: 500, message: 'Fallback failed' } }));
    const srv = makeDataSourceSrv({ query });
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');
    const result = await getPiTrendsRecordedHistoryForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'OTHER' },
    ], { from: 1000, to: 2000 }, srv);
    expect(query).toHaveBeenCalledTimes(2);
    expect(Object.values(result)).toHaveLength(2);
    for (const item of Object.values(result)) {
      expect(item).toMatchObject({ status: 'error', error: expect.objectContaining({ message: 'Fallback failed', status: 500 }) });
    }
  });

  it('valida estrutura do fallback e preserva exceptions do Observable', async () => {
    const query = jest.fn().mockReturnValueOnce(throwError(() => ({ status: 500, message: 'HTTP 500' })))
      .mockReturnValue(of({ data: [{ fields: [] }] }));
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');
    const result = await getPiTrendsRecordedHistoryForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
    ], { from: 1000, to: 2000 }, makeDataSourceSrv({ query }));
    expect(query).toHaveBeenCalledTimes(2);
    expect(Object.values(result)[0]).toMatchObject({ status: 'error', error: expect.objectContaining({ message: 'Resposta histórica inválida: série sem campos Time/Value' }) });
  });

  it.each([8, 24, 7 * 24])('mantém maxDataPoints constante ao navegar por %i horas', async (hours) => {
    const query = jest.fn(async (_request: unknown) => ({ data: [] }));
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query });
    const to = Date.parse('2026-08-07T12:00:00.000Z');
    const { getPiTrendsHistoryForRange } = await import('../piDataSource');

    await getPiTrendsHistoryForRange([
      { dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' },
    ], { from: to - hours * 60 * 60 * 1000, to }, dataSourceSrv, { maxDataPoints: 1_200 });

    expect(query.mock.calls[0][0]).toMatchObject({ maxDataPoints: 1_200 });
  });

  it('controla série vazia e preserva mudanças de estado de PI Points digitais/string', async () => {
    const emptyQuery = jest.fn(async () => ({ data: [{ refId: 'A', fields: [{ name: 'Time', values: [] }, { name: 'SINUSOID', values: [] }] }] }));
    const emptySrv = makeDataSourceSrv({ dataSources: [makeDataSource({ isDefault: true })], query: emptyQuery });
    const { getPiTrendHistory } = await import('../piDataSource');
    await expect(getPiTrendHistory({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'SINUSOID' }, emptySrv))
      .resolves.toEqual({ pointName: 'SINUSOID', points: [] });

    const digitalSrv = makeDataSourceSrv({
      dataSources: [makeDataSource({ isDefault: true })],
      query: async () => ({ data: [{ refId: 'A', fields: [
        { name: 'Time', values: ['2026-08-06T12:00:00.000Z', '2026-08-06T12:05:00.000Z'] },
        { name: 'State', values: ['Running', 'Stopped'] },
      ] }] }),
    });
    await expect(getPiTrendHistory({ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'State' }, digitalSrv))
      .resolves.toEqual({
        pointName: 'State',
        points: [],
        states: [
          { time: Date.parse('2026-08-06T12:00:00.000Z'), value: 'Running' },
          { time: Date.parse('2026-08-06T12:05:00.000Z'), value: 'Stopped' },
        ],
        historicalValues: [
          { timestamp: Date.parse('2026-08-06T12:00:00.000Z'), value: 'Running' },
          { timestamp: Date.parse('2026-08-06T12:05:00.000Z'), value: 'Stopped' },
        ],
      });
  });

  it('constrói corretamente o payload para consulta de tendências do histórico PI Vision com datas ISO (TimeEq payload validation)', async () => {
    let capturedRequest: any;
    const query = jest.fn(async (request) => {
      capturedRequest = request;
      return { data: [] };
    });
    
    const dataSourceSrv = makeDataSourceSrv({ dataSources: [makeDataSource()], query });
    const bindings = [{ dataSourceUid: 'pi-default', serverPath: 'pims', pointName: 'LFI_PRB24_TRANSLACAO_FRENTE' }];
    const timeRange = { from: 1700000000000, to: 1700086400000 };
    
    const { getPiTrendsRecordedHistoryForRange } = await import('../piDataSource');
    await getPiTrendsRecordedHistoryForRange(bindings, timeRange, dataSourceSrv);
    
    expect(query).toHaveBeenCalled();
    expect(capturedRequest).toBeDefined();
    expect(capturedRequest.range.raw.from).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/); // it's an ISO string, NOT -24h
    expect(capturedRequest.range.raw.to).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/); // it's an ISO string, NOT *
  });
});
