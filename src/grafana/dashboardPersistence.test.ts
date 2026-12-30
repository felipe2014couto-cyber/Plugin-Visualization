const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock('@grafana/runtime', () => ({ getBackendSrv: () => ({ get: mockGet, post: mockPost }) }));

import { createDisplayDocument } from '../display';
import { createEmptyScene } from '../vision3d/scene/SceneDocument';
import { createSceneProject } from '../vision3d/scene/SceneProject';
import { getPimsVisionStorageContext, loadPimsVisionDashboard, savePimsVisionDashboard, DashboardWriteConflictError } from './dashboardPersistence';

describe('Pims Vision dashboard persistence', () => {
  beforeEach(() => {mockGet.mockReset(); mockPost.mockReset();});

  it('loads and validates the 3D project from the existing pimsVision dashboard document', async () => {
    const project = createSceneProject(createEmptyScene());
    mockGet.mockResolvedValue({ dashboard: { version: 6, pimsVision: { ...createDisplayDocument({ name: '3D' }), vision3dProject: project } }, meta: { folderUid: 'folder-a' } });
    const loaded = await loadPimsVisionDashboard('dashboard-a');
    expect(loaded?.version).toBe(6);
    expect(loaded?.folderUid).toBe('folder-a');
    expect(loaded?.document.vision3dProject).toEqual(project);
    expect(mockGet).toHaveBeenCalledWith('/api/dashboards/uid/dashboard-a');
  });

  it('preserves Grafana read-only permission metadata when loading a dashboard', async () => {
    mockGet.mockResolvedValue({ dashboard: { version: 6, pimsVision: createDisplayDocument() }, meta: { canEdit: false } });
    await expect(loadPimsVisionDashboard('dashboard-view-only')).resolves.toMatchObject({ canEdit: false });
  });

  it('migrates a saved project without an identity without marking it as a different document', async () => {
    const legacyProject = { ...createSceneProject(createEmptyScene()), projectId: undefined };
    mockGet.mockResolvedValue({ dashboard: { version: 2, pimsVision: { ...createDisplayDocument(), vision3dProject: legacyProject } } });
    const loaded = await loadPimsVisionDashboard('legacy-dashboard');
    expect(loaded?.document.vision3dProject?.projectId).toMatch(/^vision3d-/);
    expect(loaded?.document.vision3dProject?.scenes).toEqual(legacyProject.scenes);
  });

  it('saves the project atomically with the existing display document and dashboard version', async () => {
    const project = createSceneProject(createEmptyScene());
    const document = { ...createDisplayDocument({ name: 'Projeto 3D' }), vision3dProject: project };
    mockPost.mockResolvedValue({ uid: 'dashboard-a', url: '/d/dashboard-a', version: 7 });
    await savePimsVisionDashboard(document, 'dashboard-a', 'folder-a', 6);
    expect(mockPost).toHaveBeenCalledWith('/api/dashboards/db', expect.objectContaining({
      dashboard: expect.objectContaining({ uid: 'dashboard-a', version: 6, pimsVision: document }),
      folderUid: 'folder-a', overwrite: true,
    }));
    const savedDashboard = mockPost.mock.calls[0][1].dashboard as { panels: Array<Record<string, unknown>>; links: Array<{ url: string }> };
    expect(savedDashboard.panels[0]).toMatchObject({
      type: 'pims-display-preview-panel',
      gridPos: { x: 0, y: 0, w: 24, h: 24 },
      options: { operational3d: { dashboardUid: 'dashboard-a', project } },
    });
    expect(savedDashboard.links[0].url).toContain('module=vision3d');
  });

  it('keeps traditional 2D dashboards on the existing app redirect', async () => {
    mockPost.mockResolvedValue({ uid: 'dashboard-2d', url: '/d/dashboard-2d', version: 1 });
    await savePimsVisionDashboard(createDisplayDocument({ name: 'Tradicional' }));
    const dashboard = mockPost.mock.calls[0][1].dashboard as { panels: Array<{ type: string; options: { mode?: string; content?: string } }> };
    expect(dashboard.panels[0].type).toBe('text');
    expect(dashboard.panels[0].options.mode).toBe('html');
    expect(dashboard.panels[0].options.content).toContain('/a/pims-vision-app?dashboardUid=');
  });

  it('reads the current version before overwriting when a cached dashboard has no version', async () => {
    mockGet.mockResolvedValue({ dashboard: { version: 4 } });
    mockPost.mockResolvedValue({ uid: 'dashboard-a', url: '/d/dashboard-a', version: 5 });
    await savePimsVisionDashboard(createDisplayDocument(), 'dashboard-a');
    expect(mockPost.mock.calls[0][1].dashboard.version).toBe(4);
  });

  it('surfaces Grafana optimistic-write conflicts', async () => {
    const conflict = Object.assign(new Error('version conflict'), { status: 412 });
    mockPost.mockRejectedValue(conflict);
    await expect(savePimsVisionDashboard(createDisplayDocument(), 'dashboard-a', '', 3)).rejects.toBeInstanceOf(DashboardWriteConflictError);
  });

  it('scopes local draft keys to the Grafana organization and user IDs', async () => {
    mockGet.mockImplementation((url: string) => Promise.resolve(url === '/api/user' ? { id: 12 } : { id: 8 }));
    await expect(getPimsVisionStorageContext()).resolves.toBe('org-8-user-12');
  });
});
