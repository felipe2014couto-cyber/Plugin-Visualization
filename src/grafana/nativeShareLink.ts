import { config, getBackendSrv } from '@grafana/runtime';
import { loadPimsVisionDashboard } from './dashboardPersistence';
import { parseTimeExpression } from '../time/timeRange';
import { createNativeSharePanel } from './nativeShareDashboard';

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

export async function createDisplayShareLink(sourceUid: string): Promise<string> {
  if (!/^[a-zA-Z0-9_-]{1,33}$/.test(sourceUid)) {
    throw new Error('O identificador desta tela não permite criar um dashboard público.');
  }
  const source = await loadPimsVisionDashboard(sourceUid);
  if (!source) throw new Error('Salve a tela antes de compartilhar.');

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
      panels: [createNativeSharePanel(source.document)],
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
  return `${window.location.origin}${config.appSubUrl}/public-dashboards/${encodeURIComponent(shared.accessToken)}?kiosk=1&autofitpanels=true`;
}
