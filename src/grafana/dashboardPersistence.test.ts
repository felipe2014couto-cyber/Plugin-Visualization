const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock('@grafana/runtime', () => ({ getBackendSrv: () => ({ get: mockGet, post: mockPost }) }));

import { createDisplayDocument } from '../display';
import { createEmptyScene } from '../vision3d/scene/SceneDocument';
import { createSceneProject } from '../vision3d/scene/SceneProject';
import { getPimsVisionStorageContext, loadPimsVisionDashboard, migrateLegacy3DDashboard, savePimsVisionDashboard, DashboardWriteConflictError } from './dashboardPersistence';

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

  it('restores the complete multi-scene project from the dashboard UID', async () => {
    const project = createSceneProject(createEmptyScene());
    project.scenes.push({ ...createEmptyScene(), id: 'scene-secondary', name: 'Cena secundária' });
    project.activeSceneId = 'scene-secondary';
    mockGet.mockResolvedValue({ dashboard: { version: 9, pimsVision: { ...createDisplayDocument({ name: '3D mult cena' }), vision3dProject: project } }, meta: { canEdit: true } });

    const loaded = await loadPimsVisionDashboard('dashboard-multi-scene');

    expect(loaded?.document.vision3dProject?.activeSceneId).toBe('scene-secondary');
    expect(loaded?.document.vision3dProject?.scenes).toEqual(project.scenes);
    expect(mockGet).toHaveBeenCalledWith('/api/dashboards/uid/dashboard-multi-scene');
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
    mockGet.mockResolvedValue({ dashboard: { uid: 'dashboard-a', title: 'Anterior', version: 6, tags: ['industrial'], panels: [] }, meta: { folderUid: 'folder-a', canEdit: true } });
    mockPost.mockResolvedValue({ uid: 'dashboard-a', url: '/d/dashboard-a', version: 7 });
    await savePimsVisionDashboard(document, 'dashboard-a', 'folder-a', 6);
    expect(mockPost).toHaveBeenCalledWith('/api/dashboards/db', expect.objectContaining({
      dashboard: expect.objectContaining({ uid: 'dashboard-a', version: 6, pimsVision: document }),
      folderUid: 'folder-a', overwrite: true,
    }));
    const savedDashboard = mockPost.mock.calls[0][1].dashboard as { panels: Array<Record<string, unknown>>; links: Array<{ url: string }> };
    expect(savedDashboard.panels[0]).toMatchObject({
      type: 'text',
      gridPos: { x: 0, y: 0, w: 24, h: 1 },
      options: { mode: 'html' },
    });
    expect((savedDashboard.panels[0].options as { content: string }).content).toContain('module=vision3d');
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

  it('creates 3D projects with the same app redirect route and selects Visão 3D by UID', async () => {
    const project = createSceneProject(createEmptyScene());
    mockPost.mockResolvedValue({ uid: 'dashboard-new-3d', url: '/d/dashboard-new-3d', version: 1 });
    await savePimsVisionDashboard({ ...createDisplayDocument({ name: 'Projeto 3D' }), vision3dProject: project });
    const dashboard = mockPost.mock.calls[0][1].dashboard as { uid: string; panels: Array<{ type: string; options: { content?: string } }>; links: Array<{ url: string }> };
    expect(dashboard.panels).toEqual([expect.objectContaining({
      type: 'text',
      options: { mode: 'html', content: expect.stringContaining(`dashboardUid=${dashboard.uid}&module=vision3d`) },
    })]);
    expect(dashboard.links[0].url).toContain(`dashboardUid=${dashboard.uid}&module=vision3d`);
    expect(dashboard.panels[0].options.content).toContain('window.location.replace');
  });

  it('offers native-panel publishing for a tagged 3D dashboard using the app redirect', async () => {
    const project = createSceneProject(createEmptyScene());
    mockGet.mockResolvedValue({ dashboard: {
      uid: 'legacy-3d', tags: ['pims-vision'], pimsVision: { ...createDisplayDocument(), vision3dProject: project },
      panels: [{ id: 1, type: 'text', options: { mode: 'html', content: '<iframe src="/a/pims-vision-app?dashboardUid=legacy-3d"></iframe>' } }],
    }, meta: { canEdit: true } });
    await expect(loadPimsVisionDashboard('legacy-3d')).resolves.toMatchObject({ canEdit: true, canPublishNative3dPanel: true });
  });

  it('backs up and replaces only the matching legacy panel with optimistic version control', async () => {
    const project = createSceneProject(createEmptyScene());
    const extraPanel = { id: 3, type: 'text', title: 'Preservado', gridPos: { x: 0, y: 30, w: 12, h: 5 }, options: { content: 'keep me' } };
    const original = {
      dashboard: {
        uid: 'legacy-3d', id: 41, title: 'Linha salva', version: 8, tags: ['pims-vision', 'industrial'],
        pimsVision: { ...createDisplayDocument({ name: 'Projeto salvo' }), vision3dProject: project },
        panels: [{ id: 1, type: 'text', gridPos: { x: 0, y: 0, w: 24, h: 1 }, options: { mode: 'html', content: '<iframe src="/a/pims-vision-app?dashboardUid=legacy-3d"></iframe>' } }, extraPanel],
        links: [{ title: 'Mantido', url: '/dashboards' }], annotations: { list: [{ name: 'Mantida' }] },
      },
      meta: { folderUid: 'folder-7', canEdit: true, slug: 'linha-salva' },
    };
    const operations: string[] = [];
    mockGet.mockResolvedValue(original);
    mockPost.mockImplementation(async () => {operations.push('save'); return { uid: 'legacy-3d', url: '/d/legacy-3d', version: 9 };});
    let backup: unknown;
    const result = await migrateLegacy3DDashboard('legacy-3d', 8, (value) => {operations.push('backup'); backup = value;});

    expect(operations).toEqual(['backup', 'save']);
    expect(backup).toEqual(original);
    expect(result).toMatchObject({ uid: 'legacy-3d', version: 9 });
    expect(mockPost).toHaveBeenCalledWith('/api/dashboards/db', expect.objectContaining({
      folderUid: 'folder-7', overwrite: true,
      dashboard: expect.objectContaining({
        uid: 'legacy-3d', id: 41, title: 'Linha salva', version: 8, tags: ['pims-vision', 'industrial'],
        pimsVision: original.dashboard.pimsVision,
        links: original.dashboard.links,
        annotations: original.dashboard.annotations,
        panels: [expect.objectContaining({ type: 'pims-display-preview-panel', gridPos: { x: 0, y: 0, w: 24, h: 24 }, options: expect.objectContaining({ operational3d: { dashboardUid: 'legacy-3d', project } }) }), extraPanel],
      }),
    }));
  });

  it('updates the saved document while keeping a 3D app redirect panel and its UID', async () => {
    const project = createSceneProject(createEmptyScene());
    const original = {
      dashboard: {
        uid: 'legacy-save', title: 'Projeto legado', version: 3, tags: ['pims-vision'],
        pimsVision: { ...createDisplayDocument({ name: 'Projeto legado' }), vision3dProject: project },
        panels: [{ id: 4, type: 'text', gridPos: { x: 0, y: 0, w: 24, h: 1 }, options: { mode: 'html', content: '<iframe src="/a/pims-vision-app?dashboardUid=legacy-save"></iframe>' } }],
      },
      meta: { folderUid: 'folder-legacy', canEdit: true },
    };
    mockGet.mockResolvedValue(original);
    mockPost.mockResolvedValue({ uid: 'legacy-save', url: '/d/legacy-save', version: 4 });

    await savePimsVisionDashboard({ ...createDisplayDocument({ name: 'Projeto atualizado' }), vision3dProject: project }, 'legacy-save', 'folder-legacy', 3);

    const saved = mockPost.mock.calls[0][1].dashboard as { uid: string; pimsVision: { name: string }; panels: Array<{ id: number; type: string; options: { content?: string } }> };
    expect(saved.uid).toBe('legacy-save');
    expect(saved.pimsVision.name).toBe('Projeto atualizado');
    expect(saved.panels[0]).toMatchObject({ id: 4, type: 'text' });
    expect(saved.panels[0].options.content).toContain('dashboardUid=legacy-save&module=vision3d');
  });

  it('preserves an explicitly native panel and unrelated panels on subsequent project saves', async () => {
    const project = createSceneProject(createEmptyScene());
    const native3dPanel = {
      id: 1, type: 'pims-display-preview-panel', title: 'Projeto', transparent: true,
      gridPos: { x: 0, y: 0, w: 24, h: 24 }, options: { operational3d: { dashboardUid: 'dashboard-native', project } },
    };
    const extraPanel = { id: 2, type: 'text', title: 'Operação', gridPos: { x: 0, y: 30, w: 12, h: 5 }, options: { content: 'preservado' } };
    mockGet.mockResolvedValue({ dashboard: {
      uid: 'dashboard-native', title: 'Projeto', version: 10, tags: ['industrial'], editable: false,
      pimsVision: { ...createDisplayDocument({ name: 'Projeto' }), vision3dProject: project }, panels: [native3dPanel, extraPanel],
      links: [{ title: 'Ajuda', url: '/help' }], time: { from: 'now-24h', to: 'now' },
    }, meta: { folderUid: 'folder-b', canEdit: true } });
    mockPost.mockResolvedValue({ uid: 'dashboard-native', url: '/d/dashboard-native', version: 11 });

    await savePimsVisionDashboard({ ...createDisplayDocument({ name: 'Projeto atualizado' }), vision3dProject: project }, 'dashboard-native', 'stale-folder', 10);

    const dashboard = mockPost.mock.calls[0][1].dashboard as { panels: Array<Record<string, unknown>>; tags: string[]; editable: boolean; time: unknown; links: unknown; title: string };
    expect(dashboard.panels.map((panel) => panel.type)).toEqual(['pims-display-preview-panel', 'text']);
    expect(dashboard.panels[0]).toMatchObject({ options: { operational3d: { dashboardUid: 'dashboard-native', project } } });
    expect(dashboard.panels[1]).toEqual(extraPanel);
    expect(dashboard.tags).toEqual(['industrial', 'pims-vision']);
    expect(dashboard.editable).toBe(false);
    expect(dashboard.time).toEqual({ from: 'now-24h', to: 'now' });
    expect(dashboard.links).toEqual([{ title: 'Ajuda', url: '/help' }]);
    expect(mockPost.mock.calls[0][1].folderUid).toBe('folder-b');
  });

  it('refuses a concurrent dashboard version before exporting or saving a migration', async () => {
    const project = createSceneProject(createEmptyScene());
    mockGet.mockResolvedValue({ dashboard: {
      uid: 'legacy-3d', version: 9, tags: ['pims-vision'], pimsVision: { ...createDisplayDocument(), vision3dProject: project },
      panels: [{ id: 1, type: 'text', options: { mode: 'html', content: '<iframe src="/a/pims-vision-app?dashboardUid=legacy-3d"></iframe>' } }],
    }, meta: { canEdit: true } });
    const backup = jest.fn();
    await expect(migrateLegacy3DDashboard('legacy-3d', 8, backup)).rejects.toBeInstanceOf(DashboardWriteConflictError);
    expect(backup).not.toHaveBeenCalled();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('refuses to migrate an untagged dashboard or one without confirmed edit permission', async () => {
    mockGet.mockResolvedValue({ dashboard: { uid: 'legacy-3d', tags: ['pims-vision'] }, meta: { canEdit: false } });
    await expect(migrateLegacy3DDashboard('legacy-3d', undefined, jest.fn())).rejects.toThrow('não é um projeto 3D válido');
    expect(mockPost).not.toHaveBeenCalled();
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
