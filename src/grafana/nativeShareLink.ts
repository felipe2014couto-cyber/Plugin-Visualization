import { config, getBackendSrv } from '@grafana/runtime';
import { loadPimsVisionDashboard } from './dashboardPersistence';
import { parseTimeExpression } from '../time/timeRange';
import { createNativeSharePanel } from './nativeShareDashboard';
import { authorizePublicDisplaySip, getDisplaySipRevision, OracleApiError } from '../components/SqlQuery/oracleApi';
import type { DisplayDocument } from '../display/displayDocument';
import type { ProgrammingElement } from '../display/createProgramming';

export async function approveSavedDisplaySip(sourceUid: string, document: DisplayDocument) {
  const revisions: Record<string, string> = {};
  const now = Date.now();
  const from = parseTimeExpression(document.timeSelection?.startExpression ?? '*-8h', now);
  const to = parseTimeExpression(document.timeSelection?.endExpression ?? '*', now);
  const range = from !== undefined && to !== undefined ? { from, to } : undefined;
  for (const element of document.elements) {
    if (element.type !== 'programming') {
      continue;
    }
    const sip = (element as ProgrammingElement).properties.sip;
    if (!sip?.enabled || !sip.sql.trim()) {
      continue;
    }
    try {
      revisions[element.id] = await getDisplaySipRevision(sourceUid, element.id);
    } catch (error) {
      if (!(error instanceof OracleApiError) || error.status !== 403) {throw error;}
      revisions[element.id] = await getDisplaySipRevision(sourceUid, element.id, true, range);
    }
  }
  return revisions;
}

interface SharedDashboard {
  accessToken: string;
  uid: string;
  isEnabled: boolean;
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { status?: number }).status === 404;
}

function toGrafanaTime(expression: string | undefined, fallback: string): string {
  if (!expression) return fallback;
  if (expression === '*') return 'now';
  if (/^\*-[1-9]\d*(s|m|h|d|w|mo)$/.test(expression)) {
    return expression.replace('*', 'now').replace(/mo$/, 'M');
  }
  const timestamp = parseTimeExpression(expression);
  return timestamp === undefined ? fallback : new Date(timestamp).toISOString();
}

function buildPublicDashboardUrl(accessToken: string): string {
  return `${window.location.origin}${config.appSubUrl}/public-dashboards/${encodeURIComponent(accessToken)}?kiosk=1&autofitpanels=true`;
}

export async function getDisplayShareStatus(sourceUid: string): Promise<{ isEnabled: boolean; link?: string }> {
  if (!/^[a-zA-Z0-9_-]{1,33}$/.test(sourceUid)) {
    return { isEnabled: false };
  }
  const backend = getBackendSrv();
  const sharePath = `/api/dashboards/uid/public-${sourceUid}/public-dashboards`;
  const current = await backend.get<SharedDashboard>(sharePath, undefined, undefined, { showErrorAlert: false })
    .catch((error: unknown) => { if (!isMissing(error)) throw error; return undefined; });
  if (!current || !current.isEnabled) {
    return { isEnabled: false };
  }
  return {
    isEnabled: true,
    link: current.accessToken ? buildPublicDashboardUrl(current.accessToken) : undefined,
  };
}

export async function disableDisplayShareLink(sourceUid: string): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,33}$/.test(sourceUid)) {
    throw new Error('Identificador de tela inválido.');
  }
  const backend = getBackendSrv();
  const sharePath = `/api/dashboards/uid/public-${sourceUid}/public-dashboards`;
  const current = await backend.get<SharedDashboard>(sharePath, undefined, undefined, { showErrorAlert: false })
    .catch((error: unknown) => { if (!isMissing(error)) throw error; return undefined; });
  if (!current) {
    return;
  }
  await backend.patch<SharedDashboard>(`${sharePath}/${current.uid}`, {
    isEnabled: false,
    timeSelectionEnabled: true,
    annotationsEnabled: false,
    share: 'public',
  });
}

export async function createDisplayShareLink(sourceUid: string): Promise<string> {
  if (!/^[a-zA-Z0-9_-]{1,33}$/.test(sourceUid)) {
    throw new Error('O identificador desta tela não permite criar um dashboard público.');
  }
  const source = await loadPimsVisionDashboard(sourceUid);
  if (!source) throw new Error('Salve a tela antes de compartilhar.');
  const revisions = await approveSavedDisplaySip(sourceUid, source.document);

  const backend = getBackendSrv();
  const uid = `public-${sourceUid}`;
  const dashboardPath = `/api/dashboards/uid/${uid}`;
  const existing = await backend.get<{ dashboard: { pimsShareSourceUid?: string; version?: number } }>(dashboardPath, undefined, undefined, { showErrorAlert: false })
    .catch((error: unknown) => { if (!isMissing(error)) throw error; return undefined; });
  if (existing && existing.dashboard.pimsShareSourceUid !== sourceUid) {
    throw new Error('Já existe outro dashboard com o identificador do compartilhamento.');
  }

  await backend.post('/api/dashboards/db', {
    dashboard: {
      uid,
      title: `${source.document.name} (visualização externa)`,
      version: existing?.dashboard.version,
      pimsShareSourceUid: sourceUid,
      schemaVersion: 36,
      editable: false,
      time: {
        from: toGrafanaTime(source.document.timeSelection?.startExpression, 'now-8h'),
        to: toGrafanaTime(source.document.timeSelection?.endExpression, 'now'),
      },
      panels: [createNativeSharePanel(source.document, Object.keys(revisions).length ? { dashboardUid: sourceUid, revisions } : undefined)],
    },
    folderUid: source.folderUid,
    overwrite: false,
  });

  const sharePath = `${dashboardPath}/public-dashboards`;
  const current = await backend.get<SharedDashboard>(sharePath, undefined, undefined, { showErrorAlert: false })
    .catch((error: unknown) => { if (!isMissing(error)) throw error; return undefined; });
  const options = { isEnabled: true, timeSelectionEnabled: true, annotationsEnabled: false, share: 'public' };
  // Public dashboard settings can drift after creation (Grafana's UI/API can
  // change timeSelectionEnabled independently). Reapply the required policy on
  // every share-link request, including when the link is already enabled.
  const shared = !current
    ? await backend.post<SharedDashboard>(sharePath, options)
    : await backend.patch<SharedDashboard>(`${sharePath}/${current.uid}`, options);
  if (!shared.accessToken) throw new Error('O Grafana não retornou o link público.');
  if (Object.keys(revisions).length) {
    await authorizePublicDisplaySip(sourceUid);
  }
  return buildPublicDashboardUrl(shared.accessToken);
}

export async function syncDisplayShareIfEnabled(sourceUid: string): Promise<string | undefined> {
  const status = await getDisplayShareStatus(sourceUid);
  if (!status.isEnabled) {
    return undefined;
  }
  return createDisplayShareLink(sourceUid);
}
