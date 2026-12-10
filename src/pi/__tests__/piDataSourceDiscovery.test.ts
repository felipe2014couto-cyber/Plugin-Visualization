import { getBackendSrv, getDataSourceSrv, type DataSourceSrv } from '@grafana/runtime';
import { PI_DATASOURCE_TYPE, searchPiPointsWithStatus } from '../piDataSource';

jest.mock('@grafana/runtime', () => ({
  config: { datasources: {} },
  getBackendSrv: jest.fn(),
  getDataSourceSrv: jest.fn(),
}));

describe('PI datasource API discovery', () => {
  afterEach(() => jest.clearAllMocks());

  it('usa a datasource encontrada pela API quando o serviço Grafana não a lista', async () => {
    const metricFindQuery = jest.fn().mockResolvedValue([]);
    const get = jest.fn(async (ref?: { uid?: string; type?: string }) => ({
      uid: ref?.uid,
      type: ref?.type,
      metricFindQuery,
      getResource: jest.fn(async () => ({ Items: [] })),
    }));
    const dataSourceSrv = {
      getList: jest.fn(() => []),
      get,
    } as unknown as Pick<DataSourceSrv, 'getList' | 'get'>;
    const apiGet = jest.fn().mockResolvedValue([
      { uid: 'pims-from-api', name: 'PIMS', type: PI_DATASOURCE_TYPE, isDefault: false },
    ]);

    (getDataSourceSrv as jest.Mock).mockReturnValue(dataSourceSrv);
    (getBackendSrv as jest.Mock).mockReturnValue({ get: apiGet });

    await expect(searchPiPointsWithStatus('Sinusoid')).resolves.toEqual({ results: [], hasMore: false });
    expect(apiGet).toHaveBeenCalledWith('/api/datasources', undefined, undefined, { showErrorAlert: false });
    expect(get).toHaveBeenCalledWith({ uid: 'pims-from-api', type: PI_DATASOURCE_TYPE });
  });
});
