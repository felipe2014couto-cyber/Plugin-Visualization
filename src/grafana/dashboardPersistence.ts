import { getBackendSrv } from '@grafana/runtime';
import type { DisplayDocument } from '../display';
import { PLUGIN_BASE_URL } from '../constants';
import { deserializeSceneProject, serializeSceneProject } from '../vision3d/scene/SceneProject';

const PIMS_VISION_DASHBOARD_TAG = 'pims-vision';
const PIMS_VISION_PANEL_ID = 1;

interface GrafanaDashboardResponse {
  dashboard?: {
    pimsVision?: DisplayDocument;
    version?: number;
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
  return savedDocument
    ? { document: document!, folderUid: response.meta?.folderUid ?? '', version: response.dashboard?.version, canEdit: response.meta?.canEdit }
    : undefined;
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
): Promise<SaveDashboardResponse> {
  const title = document.name.trim() || 'Visualization';
  // Gerar o UID no cliente permite incluir o link correto no painel já na
  // primeira gravação. Antes, toda ação de salvar fazia dois POSTs completos:
  // um para o Grafana gerar o UID e outro apenas para corrigir esse link.
  const uid = dashboardUid ?? createDashboardUid();
  if (document.vision3dProject) {serializeSceneProject(document.vision3dProject);}
  let version = dashboardVersion;
  if (dashboardUid && version === undefined) {
    const current = await getBackendSrv().get<{ dashboard?: { version?: number } }>(`/api/dashboards/uid/${encodeURIComponent(dashboardUid)}`);
    version = current.dashboard?.version;
    if (!Number.isSafeInteger(version) || Number(version) < 0) {throw new Error('Não foi possível confirmar a versão atual do dashboard.');}
  }
  try {
    return await getBackendSrv().post<SaveDashboardResponse>('/api/dashboards/db', {
      dashboard: { ...createDashboardModel(document, title, uid), ...(version === undefined ? {} : { version }) },
      folderUid,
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

function createDashboardModel(document: DisplayDocument, title: string, uid?: string) {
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
    panels,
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
    }],
  };
}

export function createDashboardRedirectHtml(appUrl: string): string {
  return `<iframe src="about:blank" style="display:none;width:0;height:0;border:0;" onload="try{window.location.replace('${appUrl}')}catch(e){}"></iframe>`;
}


function normalizeDashboardTitle(title: string): string {
  return title.trim().toLocaleLowerCase();
}
