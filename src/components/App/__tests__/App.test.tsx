import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createTheme } from '@grafana/data';
import {
  checkPiConnection,
  getPiPointRawCurrentValue,
  getPiPointsCurrentValues,
  getPiTrendsPlotDataForRange,
  getPiTrendsRecordedHistoryForRange,
  type PiPointValue,
} from '../../../pi';
import { createDisplayDocument } from '../../../display';
import { createProgramming } from '../../../display/createProgramming';
import { createEmptyScene } from '../../../vision3d/scene/SceneDocument';
import { createSceneProject, type SceneProjectDocument } from '../../../vision3d/scene/SceneProject';
import { App, loadFinalTrendForRange, VISUALIZATION_THEME_STORAGE_KEY } from '../App';

const mockGetBackendSrv = jest.fn();
const mockPostBackendSrv = jest.fn();

jest.mock('@grafana/runtime', () => ({
  PluginPage: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  getBackendSrv: () => ({ get: mockGetBackendSrv, post: mockPostBackendSrv }),
}));

jest.mock('@grafana/ui', () => {
  const actual = jest.requireActual('@grafana/ui');
  return {
    ...actual,
    useStyles2: <T,>(getStyles: (theme: unknown) => T) => getStyles(createTheme()),
    Icon: () => null,
    Button: ({ children, ...props }: any) => <button {...props}>{children}</button>,
    Input: (props: any) => <input {...props} />,
    Field: ({ children, label }: any) => <div>{label}{children}</div>,
    SecretInput: ({ isConfigured, ...props }: any) => <input type="password" {...props} />,
  };
});

jest.mock('../../../pi', () => ({
  checkPiConnection: jest.fn(),
  createProgressiveTrendLoader: jest.fn(() => jest.fn(async () => ({}))),
  getPiTrendsHistoryForRange: jest.fn(async () => ({})),
  getPiPointsCurrentValues: jest.fn(async () => ({})),
  getPiPointRawCurrentValue: jest.fn(async () => ({ value: undefined })),
  getPiTrendsPlotDataForRange: jest.fn(async () => ({})),
  getPiTrendsPreviewForRange: jest.fn(async () => ({})),
  getPiTrendsRecordedHistoryForRange: jest.fn(async () => ({})),
}));

jest.mock('../../../vision3d/components/Vision3DEditor', () => ({
  Vision3DEditor: ({ active, initialProject, onProjectChange, projectLoadContextKey, serverVersion }: { active?: boolean; initialProject?: SceneProjectDocument; onProjectChange?: (project: SceneProjectDocument) => void; projectLoadContextKey?: string; serverVersion?: number }) => <div data-testid="vision3d-editor" data-active={String(active)} data-project-load-context={projectLoadContextKey} data-server-version={serverVersion ?? ''} data-project-id={initialProject?.projectId ?? ''}>MODO SIMULAÇÃO — DADOS FICTÍCIOS<button type="button" onClick={() => onProjectChange?.(createSceneProject(createEmptyScene()))}>Editar projeto 3D</button></div>,
}));
jest.mock('../../../vision3d/components/OperationalSceneViewer', () => ({
  OperationalSceneViewer: ({ project, dashboardUid }: { project: SceneProjectDocument; dashboardUid: string }) => <div data-testid="app-readonly-3d-viewer" data-project-id={project.projectId} data-dashboard-uid={dashboardUid} data-readonly="true" />,
}));

describe('App', () => {
  const checkPiConnectionMock = checkPiConnection as jest.MockedFunction<typeof checkPiConnection>;

  beforeEach(() => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app');
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
    });
    localStorage.clear();
    sessionStorage.clear();
    checkPiConnectionMock.mockReset();
    (getPiPointsCurrentValues as jest.MockedFunction<typeof getPiPointsCurrentValues>).mockClear();
    (getPiPointRawCurrentValue as jest.MockedFunction<typeof getPiPointRawCurrentValue>).mockReset();
    mockPostBackendSrv.mockReset();
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {
        return Promise.resolve({ id: 1, login: 'admin' });
      }
      if (url === '/api/org') {
        return Promise.resolve({ id: 1, orgId: 1 });
      }
      if (url.startsWith('/api/search?type=dash-folder')) {
        return Promise.resolve([]);
      }
      if (url.startsWith('/api/search?type=dash-db')) {
        return Promise.resolve([]);
      }
      return Promise.resolve({});
    });
    mockPostBackendSrv.mockResolvedValue({ uid: 'new-dashboard-uid', url: '/d/new-dashboard-uid' });
  });

  it('abre a Visão 3D em um módulo independente pela navegação lateral', async () => {
    checkPiConnectionMock.mockResolvedValue({ status: 'connected' });
    render(<App />);
    fireEvent.click(await screen.findByTestId('pims-vision-3d-tab'));

    expect(await screen.findByTestId('vision3d-editor')).toHaveTextContent('MODO SIMULAÇÃO — DADOS FICTÍCIOS');
    expect(screen.getByTestId('pims-vision-3d-workspace')).toBeVisible();
    expect(screen.getByTestId('pims-vision-3d-tab')).toBeVisible();
    expect(screen.getByTestId('vision3d-editor')).toHaveAttribute('data-active', 'true');
    fireEvent.click(screen.getByTestId('pims-vision-sheets-tab'));
    expect(screen.getByTestId('pims-vision-sheets-tab')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('vision3d-editor')).toHaveAttribute('data-active', 'false');
    fireEvent.click(screen.getByTestId('pims-vision-sql-query-tab'));
    expect(screen.getByTestId('pims-vision-sql-query-tab')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('pims-vision-programming-tab'));
    expect(screen.getByTestId('pims-vision-programming-tab')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('pims-vision-pichat-tab'));
    expect(screen.getByTestId('pims-vision-pichat-tab')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('pims-vision-3d-tab'));
    expect(screen.getByTestId('vision3d-editor')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('pims-vision-assets-panel')).toHaveStyle({ display: 'none' });
  });

  it('abre diretamente o módulo 3D e restaura o projeto carregado do dashboard pelo UID', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=dashboard-3d&module=vision3d');
    const project = createSceneProject(createEmptyScene());
    project.scenes[0].name = 'Linha 3D salva';
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 1, login: 'viewer' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url === '/api/dashboards/uid/dashboard-3d') {
        return Promise.resolve({ dashboard: { version: 12, pimsVision: { ...createDisplayDocument({ name: 'Projeto 3D' }), vision3dProject: project } }, meta: { folderUid: 'folder-3d', canEdit: true } });
      }
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);

    const editor = await screen.findByTestId('vision3d-editor');
    await waitFor(() => expect(editor).toHaveAttribute('data-active', 'true'));
    expect(editor).toHaveAttribute('data-project-id', project.projectId);
    expect(editor).toHaveAttribute('data-server-version', '12');
    expect(screen.getByTestId('pims-vision-3d-workspace')).toBeVisible();
  });

  it('mantém a tela de carregamento sem montar a cena padrão enquanto recupera o projeto 3D pelo UID', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=dashboard-3d-pending&module=vision3d');
    const project = createSceneProject(createEmptyScene());
    sessionStorage.setItem('aperam-visualization-dashboard:dashboard-3d-pending', JSON.stringify({
      ...createDisplayDocument({ name: 'Cache local antigo' }),
      vision3dProject: createSceneProject(createEmptyScene()),
    }));
    type DashboardResponse = {
      dashboard: { version: number; pimsVision: ReturnType<typeof createDisplayDocument> & { vision3dProject: SceneProjectDocument } };
      meta: { folderUid: string; canEdit: boolean };
    };
    let resolveDashboard: ((value: DashboardResponse) => void) | undefined;
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 3, login: 'editor' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url === '/api/dashboards/uid/dashboard-3d-pending') {
        return new Promise<DashboardResponse>((resolve) => {resolveDashboard = resolve;});
      }
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);

    expect(await screen.findByTestId('pims-vision-dashboard-loading')).toHaveTextContent('Carregando display');
    expect(screen.queryByTestId('vision3d-editor')).toBeNull();
    expect(screen.queryByTestId('app-readonly-3d-viewer')).toBeNull();
    resolveDashboard?.({
      dashboard: { version: 6, pimsVision: { ...createDisplayDocument({ name: 'Aguardar 3D' }), vision3dProject: project } },
      meta: { folderUid: 'folder-3d', canEdit: true },
    });
    const editor = await screen.findByTestId('vision3d-editor');
    await waitFor(() => expect(editor).toHaveAttribute('data-active', 'true'));
    expect(editor).toHaveAttribute('data-project-id', project.projectId);
  });

  it('mostra projeto 3D em visualização e bloqueia edição para quem não pode editar o dashboard', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=dashboard-view-only&module=vision3d');
    const project = createSceneProject(createEmptyScene());
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 2, login: 'viewer' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url === '/api/dashboards/uid/dashboard-view-only') {
        return Promise.resolve({ dashboard: { version: 2, pimsVision: { ...createDisplayDocument(), vision3dProject: project } }, meta: { folderUid: 'folder', canEdit: false } });
      }
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);

    expect(await screen.findByTestId('app-readonly-3d-viewer')).toHaveAttribute('data-readonly', 'true');
    expect(screen.queryByTestId('vision3d-editor')).toBeNull();
    expect(screen.getByTestId('pims-vision-save-dashboard')).toBeDisabled();
    expect(screen.getByTestId('pims-vision-save-as-dashboard')).toBeDisabled();
  });

  it('mantém um cache local em somente leitura quando o Grafana nega acesso ao dashboard', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=dashboard-forbidden&module=vision3d');
    const project = createSceneProject(createEmptyScene());
    sessionStorage.setItem('aperam-visualization-dashboard:dashboard-forbidden', JSON.stringify({
      ...createDisplayDocument({ name: 'Cache local' }), vision3dProject: project,
    }));
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 2, login: 'viewer' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url === '/api/dashboards/uid/dashboard-forbidden') {return Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 }));}
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);

    expect(await screen.findByTestId('app-readonly-3d-viewer')).toHaveAttribute('data-readonly', 'true');
    expect(screen.getByTestId('pims-vision-save-dashboard')).toBeDisabled();
    expect(screen.getByTestId('pims-vision-save-as-dashboard')).toBeDisabled();
  });

  it('offers native 3D publication only after Grafana confirms edit permission', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=dashboard-legacy&module=vision3d');
    const project = createSceneProject(createEmptyScene());
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 1, login: 'editor' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url === '/api/dashboards/uid/dashboard-legacy') {
        return Promise.resolve({ dashboard: {
          uid: 'dashboard-legacy', id: 7, title: 'Projeto 3D legado', version: 4, tags: ['pims-vision'],
          pimsVision: { ...createDisplayDocument({ name: 'Projeto 3D legado' }), vision3dProject: project },
          panels: [{ id: 1, type: 'text', gridPos: { x: 0, y: 0, w: 24, h: 1 }, options: { mode: 'html', content: '<iframe src="/a/pims-vision-app?dashboardUid=dashboard-legacy"></iframe>' } }],
        }, meta: { folderUid: 'folder-7', canEdit: true } });
      }
      return Promise.resolve({});
    });
    mockPostBackendSrv.mockResolvedValue({ uid: 'dashboard-legacy', url: '/d/dashboard-legacy', version: 5 });
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: jest.fn(() => 'blob:backup') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
    jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);

    fireEvent.click(await screen.findByTestId('pims-vision-publish-native-3d-panel'));
    await waitFor(() => expect(mockPostBackendSrv).toHaveBeenCalledWith('/api/dashboards/db', expect.objectContaining({
      folderUid: 'folder-7', overwrite: true,
      dashboard: expect.objectContaining({ uid: 'dashboard-legacy', version: 4, panels: [expect.objectContaining({ type: 'pims-display-preview-panel' })] }),
    })));
    expect(await screen.findByText('Painel operacional 3D publicado. O JSON original foi baixado antes da publicação.')).toBeInTheDocument();
  });

  it('usa PlotData para séries numéricas e Recorded para estados no carregamento final do popup', async () => {
    const numeric = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'SINUSOID', webId: 'numeric-webid' };
    const state = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'STATUS', webId: 'state-webid', pointType: 'Digital' };
    const range = { from: 1_000, to: 2_000 };
    const options = { maxDataPoints: 500, mode: 'final-only' as const, revision: 3 };
    const plotResult = { 'ds\u0000pims\u0000SINUSOID': { status: 'success' as const, series: { pointName: 'SINUSOID', points: [] } } };
    const stateResult = { 'ds\u0000pims\u0000STATUS': { status: 'success' as const, series: { pointName: 'STATUS', points: [], states: [] } } };
    const plotMock = getPiTrendsPlotDataForRange as jest.MockedFunction<typeof getPiTrendsPlotDataForRange>;
    const recordedMock = getPiTrendsRecordedHistoryForRange as jest.MockedFunction<typeof getPiTrendsRecordedHistoryForRange>;
    plotMock.mockResolvedValueOnce(plotResult);
    recordedMock.mockResolvedValueOnce(stateResult);

    await expect(loadFinalTrendForRange([numeric, state], range, options)).resolves.toEqual({ ...plotResult, ...stateResult });
    expect(plotMock).toHaveBeenCalledWith([numeric], range, options);
    expect(recordedMock).toHaveBeenCalledWith([state], range, { ...options, includeOutside: true });
  });

  it('usa Recorded como fallback atômico quando PlotData não suporta uma série do popup', async () => {
    const numeric = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'CODIGO_UM', webId: 'code-webid' };
    const range = { from: 1_000, to: 2_000 };
    const options = { maxDataPoints: 500, mode: 'final-only' as const, revision: 4 };
    const recordedResult = {
      'ds\u0000pims\u0000CODIGO_UM': {
        status: 'success' as const,
        series: { pointName: 'CODIGO_UM', points: [], states: [{ time: 900, value: 'RJNTB' }] },
      },
    };
    const plotMock = getPiTrendsPlotDataForRange as jest.MockedFunction<typeof getPiTrendsPlotDataForRange>;
    const recordedMock = getPiTrendsRecordedHistoryForRange as jest.MockedFunction<typeof getPiTrendsRecordedHistoryForRange>;
    plotMock.mockResolvedValueOnce({
      'ds\u0000pims\u0000CODIGO_UM': {
        status: 'success',
        series: { pointName: 'CODIGO_UM', points: [], states: [] },
      },
    });
    recordedMock.mockResolvedValueOnce({}).mockResolvedValueOnce(recordedResult);

    await expect(loadFinalTrendForRange([numeric], range, options)).resolves.toEqual(recordedResult);
    expect(recordedMock).toHaveBeenLastCalledWith([numeric], range, { ...options, includeOutside: true });
  });

  it('exibe o estado atual na legenda de binding legado sem pointType quando não houve evento histórico', async () => {
    const now = Date.parse('2026-09-17T11:35:27.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const state = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'DTH_INICIO', webId: 'state-webid' };
    const range = { from: now - 8 * 60 * 60 * 1000, to: now };
    const options = { maxDataPoints: 500, mode: 'final-only' as const, revision: 5 };
    const plotMock = getPiTrendsPlotDataForRange as jest.MockedFunction<typeof getPiTrendsPlotDataForRange>;
    const recordedMock = getPiTrendsRecordedHistoryForRange as jest.MockedFunction<typeof getPiTrendsRecordedHistoryForRange>;
    const currentMock = getPiPointsCurrentValues as jest.MockedFunction<typeof getPiPointsCurrentValues>;
    plotMock.mockResolvedValueOnce({
      'ds\u0000pims\u0000DTH_INICIO': { status: 'success', series: { pointName: 'DTH_INICIO', points: [], states: [] } },
    });
    recordedMock.mockResolvedValueOnce({}).mockResolvedValueOnce({
      'ds\u0000pims\u0000DTH_INICIO': {
        status: 'success',
        series: { pointName: 'DTH_INICIO', points: [], states: [{ time: now - 1_000, value: '--' }] },
      },
    });
    currentMock.mockResolvedValueOnce({
      'ds\u0000pims\u0000DTH_INICIO': {
        status: 'success',
        value: { value: '--', timestamp: new Date(now).toISOString() },
      },
    });
    (getPiPointRawCurrentValue as jest.MockedFunction<typeof getPiPointRawCurrentValue>).mockResolvedValueOnce({
      value: { Name: 'Shutdown', Value: 254, IsSystem: true },
      timestamp: '2026-09-04T10:34:12.000Z',
      quality: { good: false },
    });

    await expect(loadFinalTrendForRange([state], range, options)).resolves.toEqual({
      'ds\u0000pims\u0000DTH_INICIO': {
        status: 'success',
        series: { pointName: 'DTH_INICIO', points: [], states: [{ time: now, value: 'Shutdown' }] },
      },
    });
    expect(currentMock).toHaveBeenCalledWith([state]);
    expect(getPiPointRawCurrentValue).toHaveBeenCalledWith(state);
  });

  it('não usa o valor atual para uma janela histórica antiga', async () => {
    const now = Date.parse('2026-09-17T11:35:27.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const state = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'DTH_INICIO', pointType: 'Digital' };
    const range = { from: now - 10 * 60 * 60 * 1000, to: now - 2 * 60 * 60 * 1000 };
    const options = { maxDataPoints: 500, mode: 'final-only' as const, revision: 6 };
    const recordedMock = getPiTrendsRecordedHistoryForRange as jest.MockedFunction<typeof getPiTrendsRecordedHistoryForRange>;
    const currentMock = getPiPointsCurrentValues as jest.MockedFunction<typeof getPiPointsCurrentValues>;
    const historical = {
      'ds\u0000pims\u0000DTH_INICIO': { status: 'success' as const, series: { pointName: 'DTH_INICIO', points: [], states: [] } },
    };
    recordedMock.mockResolvedValueOnce(historical);

    await expect(loadFinalTrendForRange([state], range, options)).resolves.toEqual(historical);
    expect(currentMock).not.toHaveBeenCalled();
  });

  it('não transforma valor numérico atual em estado de série vazia', async () => {
    const now = Date.parse('2026-09-17T11:35:27.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const numeric = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'NUMERIC', webId: 'numeric-webid' };
    const range = { from: now - 60_000, to: now };
    const options = { maxDataPoints: 500, mode: 'final-only' as const, revision: 7 };
    const empty = {
      'ds\u0000pims\u0000NUMERIC': { status: 'success' as const, series: { pointName: 'NUMERIC', points: [], states: [] } },
    };
    (getPiTrendsPlotDataForRange as jest.MockedFunction<typeof getPiTrendsPlotDataForRange>).mockResolvedValueOnce(empty);
    (getPiPointsCurrentValues as jest.MockedFunction<typeof getPiPointsCurrentValues>).mockResolvedValueOnce({
      'ds\u0000pims\u0000NUMERIC': { status: 'success', value: { value: 42, timestamp: new Date(now).toISOString() } },
    });

    await expect(loadFinalTrendForRange([numeric], range, options)).resolves.toEqual(empty);
  });

  it('consulta estados raw de múltiplas séries em paralelo', async () => {
    const now = Date.parse('2026-09-17T11:35:27.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const first = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'STATE_A', webId: 'state-a', pointType: 'String' };
    const second = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'STATE_B', webId: 'state-b', pointType: 'String' };
    const range = { from: now - 60_000, to: now };
    const options = { maxDataPoints: 500, mode: 'final-only' as const, revision: 8 };
    const unresolved = Object.fromEntries([first, second].map((binding) => [
      `ds\u0000pims\u0000${binding.pointName}`,
      { status: 'success' as const, series: { pointName: binding.pointName, points: [], states: [{ time: now - 1_000, value: '--' }] } },
    ]));
    (getPiTrendsRecordedHistoryForRange as jest.MockedFunction<typeof getPiTrendsRecordedHistoryForRange>)
      .mockResolvedValueOnce(unresolved);
    (getPiPointsCurrentValues as jest.MockedFunction<typeof getPiPointsCurrentValues>).mockResolvedValueOnce(
      Object.fromEntries([first, second].map((binding) => [
        `ds\u0000pims\u0000${binding.pointName}`,
        { status: 'success', value: { value: '--', timestamp: new Date(now).toISOString() } },
      ])),
    );
    const pending = new Map<string, (value: PiPointValue) => void>();
    const rawMock = getPiPointRawCurrentValue as jest.MockedFunction<typeof getPiPointRawCurrentValue>;
    rawMock.mockImplementation((binding) => new Promise((resolve) => pending.set(binding.pointName, resolve)));

    const loading = loadFinalTrendForRange([first, second], range, options);
    await waitFor(() => expect(rawMock).toHaveBeenCalledTimes(2));
    pending.get('STATE_A')?.({ value: { Name: 'Shutdown' } });
    pending.get('STATE_B')?.({ value: 'Running' });

    await expect(loading).resolves.toMatchObject({
      'ds\u0000pims\u0000STATE_A': { series: { states: [{ time: now, value: 'Shutdown' }] } },
      'ds\u0000pims\u0000STATE_B': { series: { states: [{ time: now, value: 'Running' }] } },
    });
  });

  afterEach(() => {
    globalThis.history.replaceState(null, '', '/');
  });

  it('mostra o estado inicial de verificação da sessão', () => {
    mockGetBackendSrv.mockReturnValue(new Promise(() => undefined));
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);

    expect(screen.getByTestId('pims-vision-auth-gate')).toHaveTextContent('Verificando acesso');
  });

  it('mantém o editor disponível quando a Data Source PI falha', async () => {
    checkPiConnectionMock.mockResolvedValue({ status: 'error' });
    render(<App />);

    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());
    expect(screen.getByTestId('display-editor')).toBeInTheDocument();
    expect(screen.getByTestId('display-surface')).toBeInTheDocument();
    expect(screen.getByTestId('display-mode-edit')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Arrastar como Trend')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('pi-connection-status')).toHaveTextContent(
        'PI System: Data Source indisponível',
      ),
    );
  });

  it('organiza a pesquisa PI em Ativos ao lado da área do editor', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    expect(screen.getByTestId('pims-vision-header')).toHaveTextContent('Visualization');
    expect(screen.getByTestId('pims-vision-assets-panel')).toHaveTextContent('Data');
    expect(screen.getByTestId('pi-point-search')).toBeInTheDocument();
    expect(screen.getByTestId('pims-vision-editor-area')).toContainElement(screen.getByTestId('display-editor'));
    expect(screen.getByTestId('time-range-bar')).toBeInTheDocument();
    expect(screen.getByTestId('time-range-start')).toHaveValue('*-8h');
    expect(screen.getByTestId('time-range-end')).toHaveValue('*');
    expect(screen.getByRole('button', { name: 'Arrastar como Trend' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Ocultar barra de ferramentas' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Arrastar como Barra' })).toBeInTheDocument();
  });

  it('recolhe e reabre o painel lateral ao alternar o ícone do cubo', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    const toggle = screen.getByTestId('pims-vision-toggle-assets-panel');
    const assetsPanel = screen.getByTestId('pims-vision-assets-panel');

    expect(assetsPanel).toHaveTextContent('PI System');
    expect(toggle).toHaveAttribute('aria-label', 'Ocultar barra de ferramentas');
    expect(screen.getByTestId('display-editor-toolbar')).toBeInTheDocument();

    fireEvent.click(toggle);

    expect(screen.getByTestId('pims-vision-assets-body')).toHaveStyle({ display: 'none' });
    expect(toggle).toHaveAttribute('aria-label', 'Mostrar barra de ferramentas');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('display-editor-toolbar')).not.toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(toggle);

    expect(screen.getByTestId('pims-vision-assets-body')).toHaveStyle({ display: 'flex' });
    expect(assetsPanel).toHaveTextContent('PI System');
    expect(toggle).toHaveAttribute('aria-label', 'Ocultar barra de ferramentas');
    expect(screen.getByTestId('display-editor-toolbar')).toBeInTheDocument();
  });

  it('inicia no tema escuro e persiste a troca para o tema claro', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    expect(screen.getByTestId('pims-vision-home')).toHaveAttribute('data-visualization-theme', 'dark');
    expect(screen.getByTestId('visualization-theme-dark')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('visualization-theme-light'));

    await waitFor(() => {
      expect(screen.getByTestId('pims-vision-home')).toHaveAttribute('data-visualization-theme', 'light');
      expect(localStorage.getItem(VISUALIZATION_THEME_STORAGE_KEY)).toBe('light');
    });
  });

  it('restaura o tema persistido sem alterar a interface', async () => {
    localStorage.setItem(VISUALIZATION_THEME_STORAGE_KEY, 'light');
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    expect(screen.getByTestId('pims-vision-home')).toHaveAttribute('data-visualization-theme', 'light');
    expect(screen.getByTestId('pims-vision-assets-panel')).toBeInTheDocument();
    expect(screen.getByTestId('display-editor')).toBeInTheDocument();
    expect(screen.getByTestId('time-range-bar')).toBeInTheDocument();
  });

  it('troca para Library sem apagar a pesquisa do módulo', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('pims-vision-library-tab'));
    expect(screen.getByTestId('pims-vision-library-tab')).toHaveAttribute('aria-selected', 'true');
    fireEvent.change(await screen.findByTestId('library-symbol-search'), { target: { value: 'PV003B' } });
    fireEvent.click(screen.getByTestId('pims-vision-assets-tab'));
    expect(screen.getByTestId('pims-vision-assets-tab')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByTestId('pims-vision-library-tab'));

    expect(screen.getByTestId('library-symbol-search')).toHaveValue('PV003B');
  });

  it('exibe o módulo de Cálculos à direita de Library', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('pims-vision-calculations-tab'));

    expect(screen.getByTestId('pims-vision-calculations-tab')).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByTestId('calculations-panel')).toBeVisible();
    expect(screen.getByTestId('pims-vision-library-tab')).toHaveAttribute('aria-selected', 'false');
  });

  it('exibe o módulo de Sheets e coloca o menu PI DataLink no painel lateral', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    // Verify Sheets is NOT in the assets tab header
    expect(screen.queryByTestId('pims-vision-sheets-header-tab')).toBeNull();
    expect(screen.getByTestId('pims-vision-assets-tab')).toBeInTheDocument();
    expect(screen.getByTestId('pims-vision-library-tab')).toBeInTheDocument();
    expect(screen.getByTestId('pims-vision-calculations-tab')).toBeInTheDocument();

    // Click sheets icon in vertical rail
    fireEvent.click(screen.getByTestId('pims-vision-sheets-tab'));

    expect(screen.getByTestId('pims-vision-sheets-tab')).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByTestId('mini-sheets-panel')).toBeVisible();
    expect(screen.getByTestId('mini-sheets-cell-A1')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('pims-sheets-menu-slot')).toContainElement(screen.getByTestId('pi-datalink-ribbon')));
    expect(screen.getByTestId('mini-sheets-panel')).not.toContainElement(screen.getByTestId('pi-datalink-ribbon'));

    // Switch back to visualization
    fireEvent.click(screen.getByTestId('pims-vision-toggle-assets-panel'));
    expect(screen.getByTestId('pims-vision-toggle-assets-panel')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('display-editor')).toBeVisible();

    // Data, Library and Calculation tabs remain fully functional
    fireEvent.click(screen.getByTestId('pims-vision-library-tab'));
    expect(screen.getByTestId('pims-vision-library-tab')).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByTestId('pims-vision-calculations-tab'));
    expect(screen.getByTestId('pims-vision-calculations-tab')).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByTestId('pims-vision-assets-tab'));
    expect(screen.getByTestId('pims-vision-assets-tab')).toHaveAttribute('aria-selected', 'true');
  }, 20_000);

  it('mantém o botão do PiChat visível e abre o popover', async () => {
    checkPiConnectionMock.mockResolvedValue({ status: 'error' });

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    const piChatButton = screen.getByTestId('pims-vision-pichat-tab');
    expect(piChatButton).toBeInTheDocument();
    expect(piChatButton).toHaveAttribute('aria-label', 'PiChat');

    fireEvent.click(piChatButton);

    expect(screen.getByTestId('pichat-popover')).toBeInTheDocument();
    expect(piChatButton).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('pichat-close-button'));
    expect(screen.queryByTestId('pichat-popover')).toBeNull();
  });

  it('mantém o botão do PiChat visível quando o backend está indisponível', async () => {
    checkPiConnectionMock.mockResolvedValue({ status: 'error' });
    mockPostBackendSrv.mockRejectedValue(new Error('PiChat backend unavailable'));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    expect(screen.getByTestId('pims-vision-pichat-tab')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pims-vision-pichat-tab'));
    expect(screen.getByTestId('pichat-popover')).toBeInTheDocument();
  });

  it('salva diretamente as alterações do dashboard atual', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=current-dashboard-uid');
    const document = createDisplayDocument({ name: 'Dashboard atual' });
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {
        return Promise.resolve({ id: 1, login: 'admin' });
      }
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url.startsWith('/api/search?type=dash-folder')) {
        return Promise.resolve([]);
      }
      if (url.startsWith('/api/dashboards/uid/current-dashboard-uid')) {
        return Promise.resolve({ dashboard: { version: 3, pimsVision: document }, meta: { folderUid: 'folder-uid', canEdit: true } });
      }
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('Dashboard atual')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('pims-vision-save-dashboard')).toBeEnabled());

    fireEvent.click(screen.getByTestId('pims-vision-save-dashboard'));

    await waitFor(() => expect(mockPostBackendSrv).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mockPostBackendSrv.mock.calls[0][1]).toMatchObject({
      dashboard: expect.objectContaining({ uid: 'current-dashboard-uid' }),
      folderUid: 'folder-uid',
      overwrite: true,
    });
  });

  it('inclui alterações da Visão 3D no salvamento global do dashboard existente', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=current-dashboard-uid');
    const document = createDisplayDocument({ name: 'Dashboard com projeto 3D' });
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 1, login: 'admin' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url.startsWith('/api/search?type=dash-folder')) {return Promise.resolve([]);}
      if (url.startsWith('/api/dashboards/uid/current-dashboard-uid')) {return Promise.resolve({ dashboard: { version: 3, pimsVision: document }, meta: { folderUid: 'folder-uid', canEdit: true } });}
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    fireEvent.click(await screen.findByTestId('pims-vision-3d-tab'));
    fireEvent.click(await screen.findByRole('button', { name: 'Editar projeto 3D' }));
    await waitFor(() => expect(screen.getByTestId('pims-vision-save-dashboard')).toHaveTextContent('Salvar*'));
    fireEvent.click(screen.getByTestId('pims-vision-save-dashboard'));

    await waitFor(() => expect(mockPostBackendSrv).toHaveBeenCalledTimes(1));
    expect(mockPostBackendSrv.mock.calls[0][1].dashboard).toMatchObject({
      version: 3,
      pimsVision: { vision3dProject: expect.objectContaining({ projectVersion: 1, scenes: [expect.objectContaining({ objects: [] })] }) },
    });
  }, 30_000);

  it('preserva alterações 3D feitas enquanto o POST de salvamento está pendente', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=current-dashboard-uid');
    const document = createDisplayDocument({ name: 'Dashboard com edição concorrente' });
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 1, login: 'admin' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url.startsWith('/api/search?type=dash-folder')) {return Promise.resolve([]);}
      if (url.startsWith('/api/dashboards/uid/current-dashboard-uid')) {return Promise.resolve({ dashboard: { version: 3, pimsVision: document }, meta: { folderUid: 'folder-uid', canEdit: true } });}
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));
    let resolveSave: ((value: { uid: string; url: string; version: number }) => void) | undefined;
    mockPostBackendSrv.mockImplementation(() => new Promise((resolve) => {resolveSave = resolve;}));

    render(<App />);
    fireEvent.click(await screen.findByTestId('pims-vision-3d-tab'));
    const loadContextBeforeSave = (await screen.findByTestId('vision3d-editor')).getAttribute('data-project-load-context');
    fireEvent.click(await screen.findByRole('button', { name: 'Editar projeto 3D' }));
    await waitFor(() => expect(screen.getByTestId('pims-vision-save-dashboard')).toHaveTextContent('Salvar*'));
    fireEvent.click(screen.getByTestId('pims-vision-save-dashboard'));
    await waitFor(() => expect(mockPostBackendSrv).toHaveBeenCalledTimes(1));
    const submittedProjectId = mockPostBackendSrv.mock.calls[0][1].dashboard.pimsVision.vision3dProject.projectId;

    fireEvent.click(screen.getByRole('button', { name: 'Editar projeto 3D' }));
    await waitFor(() => expect(resolveSave).toBeDefined());
    resolveSave?.({ uid: 'current-dashboard-uid', url: '/d/current-dashboard-uid', version: 4 });

    expect(await screen.findByText('Versão salva; há novas alterações pendentes.')).toBeInTheDocument();
    expect(screen.getByTestId('pims-vision-save-dashboard')).toHaveTextContent('Salvar*');
    expect(screen.getByTestId('vision3d-editor')).toHaveAttribute('data-project-load-context', loadContextBeforeSave);
    expect(screen.getByTestId('vision3d-editor')).toHaveAttribute('data-server-version', '4');
    expect(mockPostBackendSrv.mock.calls[0][1].dashboard.pimsVision.vision3dProject.projectId).toBe(submittedProjectId);
  }, 30_000);

  it('confirma permissão antes de habilitar edição de um cache e preserva dados do dashboard ao salvar', async () => {
    const uid = 'cached-dashboard-uid';
    globalThis.history.replaceState(null, '', `/a/pims-vision-app?dashboardUid=${uid}`);
    const base = createDisplayDocument({ name: 'Dashboard em cache' });
    base.vision3dProject = createSceneProject(createEmptyScene());
    sessionStorage.setItem(`aperam-visualization-dashboard:${encodeURIComponent(uid)}`, JSON.stringify(base));
    const serverDocument = { ...base, name: 'Nome atualizado no servidor' };
    let dashboardReadCount = 0;
    let resolveDashboard: ((value: { dashboard: { version: number; pimsVision: typeof serverDocument }; meta: { folderUid: string; canEdit: boolean } }) => void) | undefined;
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 1, login: 'admin' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url.startsWith('/api/search?type=dash-folder')) {return Promise.resolve([]);}
      if (url.startsWith(`/api/dashboards/uid/${uid}`)) {
        dashboardReadCount += 1;
        if (dashboardReadCount === 1) {return new Promise((resolve) => {resolveDashboard = resolve;});}
        return Promise.resolve({ dashboard: { version: 4, pimsVision: serverDocument }, meta: { folderUid: 'folder-uid', canEdit: true } });
      }
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    expect(await screen.findByTestId('pims-vision-dashboard-loading')).toHaveTextContent('Carregando display');
    expect(screen.queryByTestId('vision3d-editor')).toBeNull();
    resolveDashboard?.({ dashboard: { version: 4, pimsVision: serverDocument }, meta: { folderUid: 'folder-uid', canEdit: true } });
    fireEvent.click(await screen.findByRole('button', { name: 'Editar projeto 3D' }));
    await waitFor(() => expect(screen.getByTestId('pims-vision-save-dashboard')).toHaveTextContent('Salvar*'));

    expect(screen.getByTestId('pims-vision-save-dashboard')).toHaveTextContent('Salvar*');
    fireEvent.click(screen.getByTestId('pims-vision-save-dashboard'));
    await waitFor(() => expect(mockPostBackendSrv).toHaveBeenCalledTimes(1));
    expect(mockPostBackendSrv.mock.calls[0][1].dashboard.version).toBe(4);
    expect(mockPostBackendSrv.mock.calls[0][1].dashboard.pimsVision.name).toBe('Nome atualizado no servidor');
    expect(mockPostBackendSrv.mock.calls[0][1].dashboard.pimsVision.vision3dProject.scenes).toHaveLength(1);
  }, 30_000);

  it('não renderiza cache 3D durante a leitura e só habilita edição após a permissão do servidor', async () => {
    const uid = 'conflicting-dashboard-uid';
    globalThis.history.replaceState(null, '', `/a/pims-vision-app?dashboardUid=${uid}`);
    const base = createDisplayDocument({ name: 'Dashboard conflitante' });
    base.vision3dProject = createSceneProject(createEmptyScene());
    sessionStorage.setItem(`aperam-visualization-dashboard:${encodeURIComponent(uid)}`, JSON.stringify(base));
    const serverDocument = { ...base, vision3dProject: { ...base.vision3dProject!, scenes: [{ ...base.vision3dProject!.scenes[0], name: 'Projeto do servidor' }] } };
    let resolveDashboard: ((value: { dashboard: { version: number; pimsVision: typeof serverDocument }; meta: { folderUid: string; canEdit: boolean } }) => void) | undefined;
    mockGetBackendSrv.mockImplementation((url: string) => {
      if (url === '/api/user') {return Promise.resolve({ id: 1, login: 'admin' });}
      if (url === '/api/org') {return Promise.resolve({ id: 1, orgId: 1 });}
      if (url.startsWith('/api/search?type=dash-folder')) {return Promise.resolve([]);}
      if (url.startsWith(`/api/dashboards/uid/${uid}`)) {return new Promise((resolve) => {resolveDashboard = resolve;});}
      return Promise.resolve({});
    });
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    expect(await screen.findByTestId('pims-vision-dashboard-loading')).toHaveTextContent('Carregando display');
    expect(screen.queryByTestId('vision3d-editor')).toBeNull();
    expect(screen.queryByTestId('app-readonly-3d-viewer')).toBeNull();
    resolveDashboard?.({ dashboard: { version: 5, pimsVision: serverDocument }, meta: { folderUid: 'folder-uid', canEdit: true } });
    expect(await screen.findByRole('button', { name: 'Editar projeto 3D' })).toBeInTheDocument();
    expect(screen.getByTestId('pims-vision-save-dashboard')).toBeEnabled();
    expect(mockPostBackendSrv).not.toHaveBeenCalled();
  }, 30_000);

  it('salva como sempre cria um novo dashboard', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());
    fireEvent.click(await screen.findByTestId('pims-vision-3d-tab'));
    const loadContextBeforeSaveAs = (await screen.findByTestId('vision3d-editor')).getAttribute('data-project-load-context');
    fireEvent.click(screen.getByTestId('pims-vision-save-as-dashboard'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Salvar como');

    fireEvent.click(screen.getByTestId('pims-vision-save-as-submit'));

    await waitFor(() => expect(mockPostBackendSrv).toHaveBeenCalledTimes(1));
    expect(mockPostBackendSrv.mock.calls[0][1]).toMatchObject({
      dashboard: expect.objectContaining({ uid: expect.stringMatching(/^pims-/) }),
      overwrite: false,
    });
    expect(globalThis.location.search).toBe('?dashboardUid=new-dashboard-uid');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('vision3d-editor')).toHaveAttribute('data-project-load-context', loadContextBeforeSaveAs);
  });

  it('exibe e altera opções de atualização automática no cabeçalho superior', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    const select = screen.getByTestId('header-auto-refresh-select') as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe('adaptativa');

    fireEvent.change(select, { target: { value: '10s' } });
    expect(select.value).toBe('10s');

    const refreshBtn = screen.getByTestId('header-refresh-now');
    expect(refreshBtn).toBeInTheDocument();
    fireEvent.click(refreshBtn);
  });

  it('exibe o módulo Programming na barra lateral e abre seu painel', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    const programmingButton = screen.getByTestId('pims-vision-programming-tab');
    expect(programmingButton).toHaveAttribute('aria-label', 'Programming');
    fireEvent.click(programmingButton);

    const programmingWorkspace = screen.getByTestId('pims-vision-programming-workspace');
    await waitFor(() => expect(programmingWorkspace.querySelector('[data-testid="programming-panel"]')).not.toBeNull());
    expect(screen.getByTestId('programming-html-editor')).toBeInTheDocument();
    expect(screen.getByTestId('programming-pi-system-toggle')).toHaveAttribute('aria-expanded', 'true');

    const lastValue = screen.getByRole('switch', { name: 'Last Value' });
    expect(lastValue).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(lastValue);
    expect(lastValue).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(lastValue);
    expect(lastValue).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Expandir Query' }));
    const queryDialog = within(screen.getByRole('dialog', { name: 'Query' }));
    expect(queryDialog.getByText('Query (0)')).toBeInTheDocument();
    expect(queryDialog.getByRole('textbox', { name: 'Pesquisar no PI System' })).toBeInTheDocument();
    fireEvent.click(queryDialog.getByRole('switch', { name: 'Last Value' }));
    fireEvent.click(queryDialog.getByRole('button', { name: 'Close dialogue' }));
    expect(screen.getByRole('switch', { name: 'Last Value' })).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByTestId('programming-pi-system-toggle'));
    expect(screen.getByTestId('programming-pi-system-toggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('remove tags individualmente e em massa na Query compartilhada', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=programming-remove-tags');
    const initial = createDisplayDocument({ name: 'Remover tags' });
    const query = ['TAG_A', 'TAG_B', 'TAG_C', 'TAG_D'].map((name) => ({
      name,
      binding: { dataSourceUid: 'ds', serverPath: 'pims', pointName: name },
    }));
    const existing = createProgramming({
      id: 'programming-remove-tags',
      html: '<div>Tags</div>',
      css: '',
      javascript: '',
      query,
      surface: initial.surface,
    });
    const dashboard = { ...initial, elements: [existing] };
    const get = mockGetBackendSrv.getMockImplementation()!;
    mockGetBackendSrv.mockImplementation((url: string) => url === '/api/dashboards/uid/programming-remove-tags'
      ? Promise.resolve({ dashboard: { pimsVision: dashboard, version: 3 }, meta: { canEdit: true } })
      : get(url));
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=programming-remove-tags');

    render(<App />);
    const displayElement = await screen.findByTestId('display-element-programming-remove-tags');
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Resolver conflito de carregamento do dashboard' })).toBeNull());
    fireEvent.contextMenu(displayElement);
    fireEvent.click(await screen.findByTestId('context-menu-edit-programming'));
    const sidebar = within(await screen.findByTestId('programming-pi-query'));
    fireEvent.click(sidebar.getByRole('button', { name: 'Remover TAG_A da consulta' }));
    expect(sidebar.getByText('Query (3)')).toBeInTheDocument();

    fireEvent.click(sidebar.getByRole('button', { name: 'Expandir Query' }));
    const expanded = within(screen.getByRole('dialog', { name: 'Query' }));
    fireEvent.click(expanded.getByRole('checkbox', { name: 'Selecionar TAG_B' }));
    fireEvent.click(expanded.getByRole('checkbox', { name: 'Selecionar TAG_C' }));
    fireEvent.click(expanded.getByRole('button', { name: 'Remover selecionadas (2)' }));
    expect(expanded.getByText('Query (1)')).toBeInTheDocument();
    expect(expanded.getByText('TAG_D')).toBeInTheDocument();

    fireEvent.click(expanded.getByRole('checkbox', { name: 'Selecionar todas' }));
    fireEvent.click(expanded.getByRole('button', { name: 'Remover selecionadas (1)' }));
    fireEvent.click(expanded.getByRole('button', { name: 'Close dialogue' }));
    expect(sidebar.getByText('Query (0)')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('programming-apply'));
    fireEvent.click(screen.getByTestId('pims-vision-save-dashboard'));
    await waitFor(() => expect(mockPostBackendSrv).toHaveBeenCalledTimes(1));
    expect(mockPostBackendSrv.mock.calls[0][1].dashboard.pimsVision.elements[0].properties.query).toEqual([]);
  }, 20_000);

  it('adiciona o Programming pronto como elemento persistente do Display', async () => {
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('pims-vision-home')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('pims-vision-programming-tab'));
    fireEvent.click(await screen.findByTestId('programming-add-to-display'));

    expect(screen.getByTestId('display-editor')).toBeInTheDocument();
    expect(document.querySelector('[data-element-type="programming"]')).not.toBeNull();
  });

  it('permite adicionar um Programming novo durante a edição sem substituir o existente', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=programming-add-existing');
    const initial = createDisplayDocument({ name: 'Adicionar Programming' });
    const existing = createProgramming({
      id: 'existing-programming',
      html: '<div>Original</div>',
      css: '',
      javascript: '',
      surface: initial.surface,
    });
    const dashboard = { ...initial, elements: [existing] };
    const get = mockGetBackendSrv.getMockImplementation()!;
    mockGetBackendSrv.mockImplementation((url: string) => url === '/api/dashboards/uid/programming-add-existing'
      ? Promise.resolve({ dashboard: { pimsVision: dashboard }, meta: { canEdit: true } })
      : get(url));
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    const existingElement = await screen.findByTestId('display-element-existing-programming');
    fireEvent.contextMenu(existingElement);
    fireEvent.click(await screen.findByTestId('context-menu-edit-programming'));

    expect(await screen.findByTestId('programming-add-to-display')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('programming-add-to-display'));

    expect(screen.getByTestId('display-editor')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-testid^="display-element-"][data-element-type="programming"]')).toHaveLength(2);
    expect(document.querySelector('[data-element-id="existing-programming"]')).toBeInTheDocument();
  });

  it('preserva o Programming existente ao navegar novamente pelo menu global', async () => {
    globalThis.history.replaceState(null, '', '/a/pims-vision-app?dashboardUid=programming-create-after-edit');
    const initial = createDisplayDocument({ name: 'Criar Programming independente' });
    const existing = createProgramming({
      id: 'programming-a',
      html: '<div>Conteúdo de A</div>',
      css: '.a { color: red; }',
      javascript: 'window.programmingA = true;',
      transparentBackground: true,
      query: [{ name: 'TAG_A', binding: { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'TAG_A' } }],
      sip: { enabled: true, sql: 'SELECT A FROM DUAL', maxRows: 25, params: { area: 'A' }, refreshMode: 'interval', refreshIntervalMs: 90_000 },
      surface: initial.surface,
    });
    const dashboard = { ...initial, elements: [existing] };
    const get = mockGetBackendSrv.getMockImplementation()!;
    mockGetBackendSrv.mockImplementation((url: string) => url === '/api/dashboards/uid/programming-create-after-edit'
      ? Promise.resolve({ dashboard: { pimsVision: dashboard }, meta: { canEdit: true } })
      : get(url));
    checkPiConnectionMock.mockReturnValue(new Promise(() => undefined));

    render(<App />);
    const element = await screen.findByTestId('display-element-programming-a');
    fireEvent.contextMenu(element);
    fireEvent.click(await screen.findByTestId('context-menu-edit-programming'));

    expect(await screen.findByRole('switch', { name: 'Usar dados do SIP' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Fundo transparente' })).toBeChecked();
    expect(screen.getByText('Query (1)')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pims-vision-programming-tab'));

    expect(await screen.findByRole('switch', { name: 'Usar dados do SIP' })).toBeChecked();
    expect(screen.getByTestId('programming-sip-sql-editor')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Fundo transparente' })).toBeChecked();
    expect(screen.getByText('Query (1)')).toBeInTheDocument();
    const workspacePreview = within(screen.getByTestId('pims-vision-programming-workspace')).getByTitle('Programming preview');
    expect(workspacePreview).toHaveAttribute('srcdoc', expect.stringContaining('Conteúdo de A'));
    expect(workspacePreview).toHaveAttribute('srcdoc', expect.stringContaining('Conteúdo de A'));
    expect(screen.getByTestId('display-element-programming-a')).toBeInTheDocument();
  }, 15_000);
});
