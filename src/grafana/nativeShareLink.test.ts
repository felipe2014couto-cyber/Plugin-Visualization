import { getBackendSrv } from '@grafana/runtime';
import { createDisplayDocument } from '../display';
import { loadPimsVisionDashboard } from './dashboardPersistence';
import { createDisplayShareLink } from './nativeShareLink';

jest.mock('@grafana/runtime', () => ({
  config: { appSubUrl: '' },
  getBackendSrv: jest.fn(),
}));

jest.mock('./dashboardPersistence', () => ({
  loadPimsVisionDashboard: jest.fn(),
}));

describe('createDisplayShareLink', () => {
  const post = jest.fn();
  const patch = jest.fn();
  const get = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (getBackendSrv as jest.Mock).mockReturnValue({ get, post, patch });
    (loadPimsVisionDashboard as jest.Mock).mockResolvedValue({
      document: createDisplayDocument({ id: 'share-test', name: 'Share test' }),
      folderUid: 'folder-test',
    });
  });

  it('reapplies time selection settings to an already enabled public link', async () => {
    get
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({
        uid: 'public-share-test',
        accessToken: 'existing-token',
        isEnabled: true,
      });
    patch.mockResolvedValue({ accessToken: 'existing-token', isEnabled: true });

    await expect(createDisplayShareLink('share-test'))
      .resolves.toBe(`${window.location.origin}/public-dashboards/existing-token?kiosk=1&autofitpanels=true`);

    expect(patch).toHaveBeenCalledWith(
      '/api/dashboards/uid/public-share-test/public-dashboards/public-share-test',
      { isEnabled: true, timeSelectionEnabled: true, annotationsEnabled: false, share: 'public' },
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/dashboards/db', expect.objectContaining({ dashboard: expect.objectContaining({ uid: 'public-share-test' }) }));
  });
});
