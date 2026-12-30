import { getBackendSrv } from '@grafana/runtime';
import type { DisplayDocument } from '../display';
import { PLUGIN_BASE_URL } from '../constants';
import { deserializeSceneProject, serializeSceneProject } from '../vision3d/scene/SceneProject';

const PIMS_VISION_DASHBOARD_TAG = 'pims-vision';
const PIMS_VISION_PANEL_ID = 1;

interface GrafanaDashboardResponse {
  dashboard?: {
    pimsVision?: DisplayDocument;
    uid?: string;
    title?: string;
    tags?: string[];
    panels?: Array<Record<string, unknown>>;
    version?: number;
    [key: string]: unknown;
  };
  meta?: {
    folderUid?: string;
    canEdit?: boolean;
  };
}

interface SaveDashboardResponse {
  uid: string;
  url: string;
  version?: number;
}

export interface GrafanaDashboardFolder {
  id: number;
  uid: string;
  title: string;
  parentFolderUid?: string;
}

interface GrafanaSearchResult {
  id: number;
  uid: string;
  title: string;
  type: 'dash-folder' | 'dash-db';
  folderUid?: string;
  parentFolderUid?: string;
}

export interface LoadedPimsVisionDashboard {
  document: DisplayDocument;
  folderUid: string;
  version?: number;
  canEdit?: boolean;
  needs3dPanelMigration?: boolean;
}

export type Legacy3DDashboardBackup = GrafanaDashboardResponse;

export interface Legacy3DDashboardMigrationResult {
  uid: string;
  version?: number;
  backup: Legacy3DDashboardBackup;
}

interface DashboardModel {
  [key: string]: unknown;
  uid?: string;
  title: string;
  tags: string[];
  schemaVersion: number;
  editable: boolean;
  time: Record<string, unknown>;
  pimsVision: DisplayDocument;
  panels: Array<Record<string, unknown>>;
  links: Array<Record<string, unknown>>;
}

export class DashboardWriteConflictError extends Error {
  constructor() {super('O dashboard foi alterado no servidor desde que foi aberto. Recarregue antes de salvar.'); this.name = 'DashboardWriteConflictError';}
}

export async function isGrafanaUserAuthenticated(): Promise<boolean> {
  try {
    const user = await getBackendSrv().get<{ id?: number; login?: string }>('/api/user');
    return Boolean(user.id && user.id > 0 && user.login && user.login.toLocaleLowerCase() !== 'anonymous');
  } catch {
    return false;
  }
}

export async function getPimsVisionStorageContext(): Promise<string> {
  const [user, organization] = await Promise.all([
    getBackendSrv().get<{ id?: number }>('/api/user'),
    getBackendSrv().get<{ id?: number; orgId?: number }>('/api/org'),
  ]);
  const userId = Number(user.id);
  const orgId = Number(organization.orgId ?? organization.id);
  if (!Number.isSafeInteger(userId) || userId <= 0 || !Number.isSafeInteger(orgId) || orgId <= 0) {
    throw new Error('Não foi possível identificar o contexto do usuário e da organização Grafana.');
  }
  return `org-${orgId}-user-${userId}`;
}

export async function loadPimsVisionFolders(): Promise<GrafanaDashboardFolder[]> {
  const results = await getBackendSrv().get<GrafanaSearchResult[]>('/api/search?type=dash-folder&limit=5000');
  return results
    .filter((result) => result.type === 'dash-folder')
    .map(({ id, uid, title, parentFolderUid }) => ({ id, uid, title, parentFolderUid }))
    .sort((first, second) => first.title.localeCompare(second.title));
}

export async function loadPimsVisionDashboard(uid: string): Promise<LoadedPimsVisionDashboard | undefined> {
  const response = await getBackendSrv().get<GrafanaDashboardResponse>(`/api/dashboards/uid/${encodeURIComponent(uid)}`);
  const savedDocument = response.dashboard?.pimsVision;
  const document = savedDocument?.vision3dProject
    ? { ...savedDocument, vision3dProject: deserializeSceneProject(JSON.stringify(savedDocument.vision3dProject)) }
    : savedDocument;
  const legacyPanel = response.dashboard?.panels?.filter((panel) => isLegacy3DRedirectPanel(panel, uid)) ?? [];
  return savedDocument
    ? { document: document!, folderUid: response.meta?.folderUid ?? '', version: response.dashboard?.version, canEdit: response.meta?.canEdit,
      needs3dPanelMigration: Boolean(savedDocument.vision3dProject && response.dashboard?.tags?.includes(PIMS_VISION_DASHBOARD_TAG) && legacyPanel.length === 1) }
    : undefined;
}

/** Replaces only this app's legacy redirect panel, backing up the exact server JSON first. */
export async function migrateLegacy3DDashboard(
  uid: string,
  expectedVersion: number | undefined,
  backupOriginal: (response: Legacy3DDashboardBackup) => void,
): Promise<Legacy3DDashboardMigrationResult> {
  const response = await getBackendSrv().get<Legacy3DDashboardBackup>(`/api/dashboards/uid/${encodeURIComponent(uid)}`);
  const dashboard = response.dashboard;
  if (!dashboard || dashboard.uid !== uid || !dashboard.tags?.includes(PIMS_VISION_DASHBOARD_TAG) || !dashboard.pimsVision?.vision3dProject) {
    throw new Error('O dashboard não é um projeto 3D válido do Aperam Visualization.');
  }
  if (response.meta?.canEdit !== true) {throw new Error('O Grafana não confirmou permissão de edição para este dashboard.');}
  if (expectedVersion !== undefined && dashboard.version !== expectedVersion) {throw new DashboardWriteConflictError();}

  const project = deserializeSceneProject(JSON.stringify(dashboard.pimsVision.vision3dProject));
  const projectJson = serializeSceneProject(project);
  const legacyPanels = (dashboard.panels ?? []).filter((panel) => isLegacy3DRedirectPanel(panel, uid));
  if (legacyPanels.length !== 1) {
    throw new Error(legacyPanels.length === 0
      ? 'Este dashboard não possui o painel Text legado de redirecionamento.'
      : 'Há mais de um painel Text compatível; a migração foi interrompida para evitar substituir o painel errado.');
  }
  const legacyPanel = legacyPanels[0];
  const oldGrid = isRecord(legacyPanel.gridPos) ? legacyPanel.gridPos : {};
  const migratedGrid = {
    x: boundedGridNumber(oldGrid.x, 0, 23),
    y: boundedGridNumber(oldGrid.y, 0, 10_000),
    w: boundedGridNumber(oldGrid.w, 24, 24),
    h: Math.max(24, boundedGridNumber(oldGrid.h, 1, 10_000)),
  };
  if ((dashboard.panels ?? []).some((panel) => panel !== legacyPanel && gridPositionsOverlap(migratedGrid, panel.gridPos))) {
    throw new Error('Outros painéis ocupam a área prevista para a cena. A migração foi interrompida para preservar o layout existente.');
  }

  const backup: Legacy3DDashboardBackup = JSON.parse(JSON.stringify(response)) as Legacy3DDashboardBackup;
  backupOriginal(backup);
  const replacement = {
    id: legacyPanel.id,
    type: 'pims-display-preview-panel',
    title: dashboard.pimsVision.name,
    transparent: true,
    gridPos: migratedGrid,
    datasource: { type: 'datasource', uid: '-- Mixed --' },
    targets: [],
    options: {
      display: dashboard.pimsVision,
      refIds: {},
      limitRefIds: [],
      operational3d: { dashboardUid: uid, project: JSON.parse(projectJson) },
    },
  };
  const panels = dashboard.panels!.map((panel) => panel === legacyPanel ? replacement : panel);
  try {
    const saved = await getBackendSrv().post<SaveDashboardResponse>('/api/dashboards/db', {
      dashboard: { ...dashboard, panels },
      folderUid: response.meta?.folderUid ?? '',
      overwrite: true,
    });
    return { uid: saved.uid, version: saved.version, backup };
  } catch (error) {
    const candidate = error as { status?: unknown; statusCode?: unknown; data?: { status?: unknown } };
    if ([409, 412].includes(Number(candidate?.status ?? candidate?.statusCode ?? candidate?.data?.status))) {throw new DashboardWriteConflictError();}
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function boundedGridNumber(value: unknown, fallback: number, max: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : fallback;
}

function gridPositionsOverlap(first: Record<string, unknown>, candidate: unknown): boolean {
  if (!isRecord(candidate)) {return false;}
  const x = boundedGridNumber(candidate.x, 0, 24);
  const y = boundedGridNumber(candidate.y, 0, 10_000);
  const w = boundedGridNumber(candidate.w, 24, 24);
  const h = boundedGridNumber(candidate.h, 1, 10_000);
  const right = boundedGridNumber(first.x, 0, 23) + boundedGridNumber(first.w, 24, 24);
  const bottom = boundedGridNumber(first.y, 0, 10_000) + boundedGridNumber(first.h, 24, 10_000);
  return boundedGridNumber(first.x, 0, 23) < x + w && right > x
    && boundedGridNumber(first.y, 0, 10_000) < y + h && bottom > y;
}

function isLegacy3DRedirectPanel(panel: Record<string, unknown>, uid: string): boolean {
  const options = isRecord(panel.options) ? panel.options : undefined;
  const content = typeof options?.content === 'string' ? options.content : '';
  const query = `dashboardUid=${encodeURIComponent(uid)}`;
  return panel.type === 'text' && options?.mode === 'html' && content.includes(PLUGIN_BASE_URL)
    && content.includes(query) && !content.includes('operational3d');
}

export async function hasDashboardTitleConflict(
  title: string,
  folderUid: string,
  dashboardUid?: string,
): Promise<boolean> {
  const query = new URLSearchParams({
    type: 'dash-db',
    folderUIDs: folderUid,
    limit: '5000',
    query: title,
  });
  const results = await getBackendSrv().get<GrafanaSearchResult[]>(`/api/search?${query.toString()}`);
  const normalizedTitle = normalizeDashboardTitle(title);

  return results.some((result) => (
    result.type === 'dash-db'
      && normalizeDashboardTitle(result.title) === normalizedTitle
      && result.uid !== dashboardUid
      && (result.folderUid ?? '') === folderUid
  ));
}

export async function savePimsVisionDashboard(
  document: DisplayDocument,
  dashboardUid?: string,
  folderUid = '',
  dashboardVersion?: number,
  backupLegacyBeforeMigration?: (response: Legacy3DDashboardBackup) => void,
): Promise<SaveDashboardResponse> {
  const title = document.name.trim() || 'Visualization';
  // Gerar o UID no cliente permite incluir o link correto no painel já na
  // primeira gravação. Antes, toda ação de salvar fazia dois POSTs completos:
  // um para o Grafana gerar o UID e outro apenas para corrigir esse link.
  const uid = dashboardUid ?? createDashboardUid();
  if (document.vision3dProject) {serializeSceneProject(document.vision3dProject);}
  let version = dashboardVersion;
  let dashboardModel = createDashboardModel(document, title, uid);
  let destinationFolderUid = folderUid;
  if (dashboardUid && document.vision3dProject) {
    const current = await getBackendSrv().get<Legacy3DDashboardBackup>(`/api/dashboards/uid/${encodeURIComponent(dashboardUid)}`);
    const currentVersion = current.dashboard?.version;
    if (!Number.isSafeInteger(currentVersion) || Number(currentVersion) < 0) {throw new Error('Não foi possível confirmar a versão atual do dashboard.');}
    if (version !== undefined && currentVersion !== version) {throw new DashboardWriteConflictError();}
    if (current.meta?.canEdit !== true) {throw new Error('O Grafana não confirmou permissão de edição para este dashboard.');}
    version = currentVersion;
    destinationFolderUid = current.meta?.folderUid ?? folderUid;
    dashboardModel = mergeExistingDashboardFor3dSave(current.dashboard!, dashboardModel, document, uid);
    if (current.dashboard?.panels?.some((panel) => isLegacy3DRedirectPanel(panel, uid))) {
      if (!backupLegacyBeforeMigration) {throw new Error('Exporte o JSON original antes de atualizar o painel Text legado.');}
      backupLegacyBeforeMigration(JSON.parse(JSON.stringify(current)) as Legacy3DDashboardBackup);
    }
  } else if (dashboardUid && version === undefined) {
    const current = await getBackendSrv().get<{ dashboard?: { version?: number } }>(`/api/dashboards/uid/${encodeURIComponent(dashboardUid)}`);
    version = current.dashboard?.version;
    if (!Number.isSafeInteger(version) || Number(version) < 0) {throw new Error('Não foi possível confirmar a versão atual do dashboard.');}
  }
  try {
    return await getBackendSrv().post<SaveDashboardResponse>('/api/dashboards/db', {
      dashboard: { ...dashboardModel, ...(version === undefined ? {} : { version }) },
      folderUid: destinationFolderUid,
      overwrite: Boolean(dashboardUid),
    });
  } catch (error) {
    const candidate = error as { status?: unknown; statusCode?: unknown; data?: { status?: unknown } };
    if ([409, 412].includes(Number(candidate?.status ?? candidate?.statusCode ?? candidate?.data?.status))) {throw new DashboardWriteConflictError();}
    throw error;
  }
}

function createDashboardUid(): string {
  const randomPart = Math.random().toString(36).slice(2, 14);
  return `pims-${Date.now().toString(36)}-${randomPart}`;
}

function createDashboardModel(document: DisplayDocument, title: string, uid?: string): DashboardModel {
  const params = new URLSearchParams({ dashboardUid: uid ?? '' });
  if (document.vision3dProject) {params.set('module', 'vision3d');}
  const appUrl = `${PLUGIN_BASE_URL}?${params.toString()}`;
  const panels = document.vision3dProject
    ? [{
      id: PIMS_VISION_PANEL_ID,
      type: 'pims-display-preview-panel',
      title: document.name,
      transparent: true,
      gridPos: { h: 24, w: 24, x: 0, y: 0 },
      datasource: { type: 'datasource', uid: '-- Mixed --' },
      targets: [],
      options: {
        display: document,
        refIds: {},
        limitRefIds: [],
        operational3d: {
          dashboardUid: uid ?? '',
          project: JSON.parse(serializeSceneProject(document.vision3dProject)) as typeof document.vision3dProject,
        },
      },
    }]
    : [{
      id: PIMS_VISION_PANEL_ID,
      type: 'text',
      title: '',
      transparent: true,
      gridPos: { h: 1, w: 24, x: 0, y: 0 },
      options: {
        mode: 'html',
        content: createDashboardRedirectHtml(appUrl),
      },
    }];
  return {
    uid,
    title,
    tags: [PIMS_VISION_DASHBOARD_TAG],
    schemaVersion: 36,
    editable: true,
    time: { from: 'now-8h', to: 'now' },
    pimsVision: document,
    panels: panels as Array<Record<string, unknown>>,
    links: [{
      asDropdown: false,
      icon: 'external link',
      includeVars: true,
      keepTime: true,
      tags: [],
      targetBlank: false,
      title: 'Abrir no Aperam Visualization',
      tooltip: '',
      type: 'link',
      url: appUrl,
    }] as Array<Record<string, unknown>>,
  };
}

function mergeExistingDashboardFor3dSave(
  current: NonNullable<Legacy3DDashboardBackup['dashboard']>,
  proposed: ReturnType<typeof createDashboardModel>,
  document: DisplayDocument,
  uid: string,
): ReturnType<typeof createDashboardModel> {
  const existingPanels = current.panels ?? [];
  const matches = existingPanels.filter((panel) => isLegacy3DRedirectPanel(panel, uid) || isOperational3dPanel(panel, uid));
  if (matches.length > 1) {throw new Error('Mais de um painel 3D do Aperam foi encontrado; o salvamento foi interrompido para preservar o dashboard.');}
  const proposedPanel = proposed.panels[0];
  let panels: Array<Record<string, unknown>>;
  if (matches.length === 1) {
    const target = matches[0];
    const oldGrid = isRecord(target.gridPos) ? target.gridPos : {};
    const gridPos: Record<string, unknown> = isLegacy3DRedirectPanel(target, uid)
      ? { x: boundedGridNumber(oldGrid.x, 0, 23), y: boundedGridNumber(oldGrid.y, 0, 10_000), w: boundedGridNumber(oldGrid.w, 24, 24), h: Math.max(24, boundedGridNumber(oldGrid.h, 1, 10_000)) }
      : isRecord(target.gridPos) ? target.gridPos : isRecord(proposedPanel.gridPos) ? proposedPanel.gridPos : { x: 0, y: 0, w: 24, h: 24 };
    if (isLegacy3DRedirectPanel(target, uid)
      && existingPanels.some((panel) => panel !== target && gridPositionsOverlap(gridPos, panel.gridPos))) {
      throw new Error('Outros painéis ocupam a área prevista para a cena. Salve ou reorganize o dashboard antes de substituir o painel legado.');
    }
    panels = existingPanels.map((panel) => panel === target ? { ...proposedPanel, id: target.id, gridPos } : panel);
  } else {
    const id = existingPanels.reduce((maximum, panel) => typeof panel.id === 'number' && Number.isSafeInteger(panel.id) ? Math.max(maximum, panel.id) : maximum, 0) + 1;
    const y = existingPanels.reduce((bottom, panel) => {
      if (!isRecord(panel.gridPos)) {return bottom;}
      return Math.max(bottom, boundedGridNumber(panel.gridPos.y, 0, 10_000) + boundedGridNumber(panel.gridPos.h, 1, 10_000));
    }, 0);
    panels = [...existingPanels, { ...proposedPanel, id, gridPos: { x: 0, y, w: 24, h: 24 } }];
  }
  const existingTags = Array.isArray(current.tags) ? current.tags.filter((tag): tag is string => typeof tag === 'string') : [];
  const existingLinks = Array.isArray(current.links) ? current.links.filter(isRecord) : undefined;
  const existingTime = isRecord(current.time) ? current.time : proposed.time;
  return {
    ...current,
    ...proposed,
    title: document.name.trim() || current.title || 'Visualization',
    editable: typeof current.editable === 'boolean' ? current.editable : proposed.editable,
    schemaVersion: typeof current.schemaVersion === 'number' ? current.schemaVersion : proposed.schemaVersion,
    tags: Array.from(new Set([...existingTags, PIMS_VISION_DASHBOARD_TAG])),
    panels,
    links: existingLinks ?? proposed.links,
    time: existingTime,
  };
}

function isOperational3dPanel(panel: Record<string, unknown>, uid: string): boolean {
  const options = isRecord(panel.options) ? panel.options : undefined;
  const operational3dValue = options?.operational3d;
  const operational3d = isRecord(operational3dValue) ? operational3dValue : undefined;
  return panel.type === 'pims-display-preview-panel' && operational3d?.dashboardUid === uid;
}

export function createDashboardRedirectHtml(appUrl: string): string {
  return `<iframe src="about:blank" style="display:none;width:0;height:0;border:0;" onload="try{window.location.replace('${appUrl}')}catch(e){}"></iframe>`;
}


function normalizeDashboardTitle(title: string): string {
  return title.trim().toLocaleLowerCase();
}
