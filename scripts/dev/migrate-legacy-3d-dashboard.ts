#!/usr/bin/env node
/* Safely migrate or restore one persisted Grafana 3D dashboard by UID. */
import { closeSync, fsyncSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { deserializeSceneProject, serializeSceneProject } from '../../src/vision3d/scene/SceneProject';

interface DashboardEnvelope {
  dashboard?: Record<string, unknown> & { uid?: string; version?: number; tags?: unknown; panels?: unknown };
  meta?: { folderUid?: string; canEdit?: boolean };
}

interface Args {
  url: string;
  uid: string;
  action: 'dry-run' | 'apply' | 'rollback';
  direction?: 'to-app' | 'to-native';
  backup?: string;
  rollback?: string;
  expectedVersion?: number;
  confirmUid?: string;
}

const PANEL_ID = 'pims-display-preview-panel';
const APP_URL = '/a/pims-vision-app';
const VISION_TAG = 'pims-vision';

function usage(): never {
  console.log(`Uso:
  GRAFANA_API_TOKEN=... node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts --uid UID [--url URL] [--dry-run]
  GRAFANA_API_TOKEN=... node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts --uid UID --apply --to-app --confirm-uid UID --backup /caminho/backup.json [--url URL]
  GRAFANA_API_TOKEN=... node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts --uid UID --apply --to-native --confirm-uid UID --backup /caminho/backup.json [--url URL]
  GRAFANA_API_TOKEN=... node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts --uid UID --rollback /caminho/backup.json --expected-version N --confirm-uid UID --backup /caminho/pre-rollback.json [--url URL]

Sem --apply ou --rollback, o utilitário executa somente dry-run. O token é lido de GRAFANA_API_TOKEN e nunca é mostrado.`);
  process.exit(0);
}

function parseArgs(argv: string[]): Args {
  if (argv.includes('--help') || argv.includes('-h')) {usage();}
  const values = new Map<string, string | true>();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) {throw new Error(`Argumento inesperado: ${key}`);}
    if (key === '--dry-run' || key === '--apply' || key === '--to-app' || key === '--to-native') {
      if (values.has(key)) {throw new Error(`Argumento repetido: ${key}`);}
      values.set(key, true);
    } else {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) {throw new Error(`Informe o valor de ${key}.`);}
      values.set(key, value);
      index += 1;
    }
  }
  const uid = values.get('--uid');
  if (typeof uid !== 'string' || !uid) {throw new Error('--uid é obrigatório.');}
  const apply = values.has('--apply');
  const rollback = values.get('--rollback');
  const dryRun = values.has('--dry-run');
  const toApp = values.has('--to-app');
  const toNative = values.has('--to-native');
  if (Number(apply) + Number(typeof rollback === 'string') + Number(dryRun) > 1) {throw new Error('Escolha apenas dry-run (padrão), --apply ou --rollback.');}
  if (toApp && toNative) {throw new Error('Escolha somente uma direção: --to-app ou --to-native.');}
  if ((toApp || toNative) && !apply) {throw new Error('--to-app/--to-native só são válidos com --apply.');}
  if (apply && toApp === toNative) {throw new Error('--apply exige exatamente uma direção: --to-app ou --to-native.');}
  const backup = values.get('--backup');
  const confirmUid = values.get('--confirm-uid');
  const expectedVersionRaw = values.get('--expected-version');
  const expectedVersion = typeof expectedVersionRaw === 'string' ? Number(expectedVersionRaw) : undefined;
  if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)) {throw new Error('--expected-version precisa ser um inteiro não negativo.');}
  if ((apply || typeof rollback === 'string') && (typeof backup !== 'string' || typeof confirmUid !== 'string')) {
    throw new Error('Aplicar ou reverter exige --backup e --confirm-uid explícitos.');
  }
  if (typeof rollback === 'string' && expectedVersion === undefined) {throw new Error('Rollback exige --expected-version igual à versão atual observada no dry-run.');}
  if (typeof rollback === 'string' && apply) {throw new Error('Não combine --apply e --rollback.');}
  const url = values.get('--url');
  return {
    url: (typeof url === 'string' ? url : process.env.GRAFANA_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, ''),
    uid,
    action: apply ? 'apply' : typeof rollback === 'string' ? 'rollback' : 'dry-run',
    direction: toApp ? 'to-app' : toNative ? 'to-native' : undefined,
    backup: typeof backup === 'string' ? backup : undefined,
    rollback: typeof rollback === 'string' ? rollback : undefined,
    expectedVersion,
    confirmUid: typeof confirmUid === 'string' ? confirmUid : undefined,
  };
}

async function requestJson(url: string, token: string, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let parsed: unknown;
  try {parsed = text ? JSON.parse(text) as unknown : undefined;} catch {parsed = text;}
  if (!response.ok) {
    const message = isRecord(parsed) && typeof parsed.message === 'string' ? parsed.message : `HTTP ${response.status}`;
    throw new Error(`${method} ${url} falhou (${response.status}): ${message}`);
  }
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function panelsOf(dashboard: DashboardEnvelope['dashboard']): Array<Record<string, unknown>> {
  const rawPanels: unknown = dashboard?.panels;
  if (!Array.isArray(rawPanels)) {return [];}
  return rawPanels.filter(isRecord);
}

function legacyPanelMatches(panel: Record<string, unknown>, uid: string): boolean {
  const options = isRecord(panel.options) ? panel.options : {};
  const content = typeof options.content === 'string' ? options.content : '';
  return panel.type === 'text' && options.mode === 'html' && content.includes(APP_URL)
    && content.includes(`dashboardUid=${encodeURIComponent(uid)}`) && !content.includes('operational3d');
}

function nativePanelMatches(panel: Record<string, unknown>, uid: string): boolean {
  const options = isRecord(panel.options) ? panel.options : {};
  const operational = isRecord(options.operational3d) ? options.operational3d : {};
  return panel.type === PANEL_ID && operational.dashboardUid === uid;
}

function validateProject(document: unknown): Record<string, unknown> {
  if (!isRecord(document) || !isRecord(document.vision3dProject)) {throw new Error('pimsVision.vision3dProject está ausente ou não é um objeto.');}
  const project = document.vision3dProject;
  // Use the app's canonical runtime validator, which also checks every scene, connection and custom component.
  return JSON.parse(serializeSceneProject(deserializeSceneProject(JSON.stringify(project)))) as Record<string, unknown>;
}

function gridPos(panel: Record<string, unknown>): Record<string, number> {
  if (!isRecord(panel.gridPos)) {throw new Error('Painel Text sem gridPos válido; migração interrompida.');}
  const { x, y, w, h } = panel.gridPos;
  if (![x, y, w, h].every((part) => typeof part === 'number' && Number.isSafeInteger(part))
    || Number(x) < 0 || Number(y) < 0 || Number(w) < 1 || Number(h) < 1 || Number(x) + Number(w) > 24) {
    throw new Error('gridPos do painel legado é inválido; migração interrompida.');
  }
  return { x: Number(x), y: Number(y), w: Number(w), h: Math.max(24, Number(h)) };
}

function overlaps(first: Record<string, number>, candidate: unknown): boolean {
  if (!isRecord(candidate)) {return false;}
  const x = Number(candidate.x); const y = Number(candidate.y); const w = Number(candidate.w); const h = Number(candidate.h);
  if (![x, y, w, h].every(Number.isFinite)) {return false;}
  return first.x < x + w && first.x + first.w > x && first.y < y + h && first.y + first.h > y;
}

function writeBackup(pathText: string, response: unknown): string {
  const path = resolve(pathText);
  const data = `${JSON.stringify(response, null, 2)}\n`;
  const fd = openSync(path, 'wx', 0o600);
  try {writeFileSync(fd, data, 'utf8'); fsyncSync(fd);} finally {closeSync(fd);}
  console.log(`Backup integral salvo (modo 0600): ${path}`);
  return path;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) {return `[${value.map(stable).join(',')}]`;}
  if (isRecord(value)) {return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;}
  return JSON.stringify(value);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.GRAFANA_API_TOKEN;
  if (!token) {throw new Error('Defina GRAFANA_API_TOKEN com um token autorizado. Não use nem informe senha.');}
  if (args.confirmUid && args.confirmUid !== args.uid) {throw new Error('--confirm-uid precisa ser idêntico a --uid.');}

  const base = `${args.url}/api/dashboards/uid/${encodeURIComponent(args.uid)}`;
  const original = await requestJson(base, token) as DashboardEnvelope;
  const dashboard = original.dashboard;
  if (!dashboard || dashboard.uid !== args.uid || !Array.isArray(dashboard.tags) || !dashboard.tags.includes(VISION_TAG)) {
    throw new Error('UID/tags não identificam um dashboard Aperam Visualization.');
  }
  if (original.meta?.canEdit !== true) {throw new Error('A API não confirmou meta.canEdit=true para este token.');}
  if (!Number.isSafeInteger(dashboard.version) || Number(dashboard.version) < 0) {throw new Error('A API não retornou uma versão válida.');}
  const project = validateProject(dashboard.pimsVision);
  const permissionUrl = `${base}/permissions`;
  const permissions = await requestJson(permissionUrl, token);
  const panels = panelsOf(dashboard);

  if (args.action === 'dry-run') {
    const legacyPanels = panels.filter((panel) => legacyPanelMatches(panel, args.uid));
    const nativePanels = panels.filter((panel) => nativePanelMatches(panel, args.uid));
    if (legacyPanels.length + nativePanels.length !== 1) {throw new Error(`Dry-run exige exatamente um painel app/native deste UID; Text=${legacyPanels.length}, nativo=${nativePanels.length}.`);}
    const sourcePanel = legacyPanels[0] ?? nativePanels[0];
    const grid = gridPos(sourcePanel);
    const overlapsOtherPanel = panels.some((panel) => panel !== sourcePanel && overlaps({ ...grid, h: 24 }, panel.gridPos));
    if (nativePanels.length === 1) {
      const options = isRecord(nativePanels[0].options) ? nativePanels[0].options : {};
      const operational = isRecord(options.operational3d) ? options.operational3d : {};
      if (stable(operational.project) !== stable(project)) {throw new Error('O projeto do painel operacional diverge do pimsVision persistido.');}
    }
    console.log(JSON.stringify({ action: 'dry-run', uid: args.uid, version: dashboard.version, folderUid: original.meta?.folderUid,
      canEdit: original.meta?.canEdit, projectVersion: project.projectVersion, scenes: Array.isArray(project.scenes) ? project.scenes.length : 0,
      components: Array.isArray(project.components) ? project.components.length : 0, sourcePanelId: sourcePanel.id,
      panelType: sourcePanel.type, state: nativePanels.length ? 'native-panel' : 'app-redirect',
      nativePublishWouldOverlap: legacyPanels.length === 1 ? overlapsOtherPanel : false,
      permissionsReadable: true, otherPanelsPreserved: panels.length - 1 }, null, 2));
    console.log('Somente leitura; nenhum backup ou POST foi realizado.');
    return;
  }

  if (args.action === 'rollback') {
    const backup = JSON.parse(readFileSync(args.rollback!, 'utf8')) as DashboardEnvelope;
    if (!backup.dashboard || backup.dashboard.uid !== args.uid || !Array.isArray(backup.dashboard.panels)) {throw new Error('O arquivo de backup não contém este UID e uma lista de painéis.');}
    if (dashboard.version !== args.expectedVersion) {throw new Error(`Conflito: versão atual ${dashboard.version}, esperada ${args.expectedVersion}.`);}
    const backupPanels = panelsOf(backup.dashboard);
    const currentIsNative = panels.filter((panel) => nativePanelMatches(panel, args.uid)).length === 1;
    const currentIsAppRedirect = panels.filter((panel) => legacyPanelMatches(panel, args.uid)).length === 1;
    const backupIsNative = backupPanels.filter((panel) => nativePanelMatches(panel, args.uid)).length === 1;
    const backupIsAppRedirect = backupPanels.filter((panel) => legacyPanelMatches(panel, args.uid)).length === 1;
    if (!((currentIsNative && backupIsAppRedirect) || (currentIsAppRedirect && backupIsNative))) {
      throw new Error('Rollback recusado: o backup e o estado atual não representam lados opostos de uma migração app/native deste UID.');
    }
    await confirm(`Confirme rollback do dashboard ${args.uid} para o JSON de ${basename(args.rollback!)}?`, args.uid);
    writeBackup(args.backup!, original);
    const restore = { ...backup.dashboard, version: dashboard.version };
    await requestJson(`${args.url}/api/dashboards/db`, token, 'POST', { dashboard: restore, folderUid: backup.meta?.folderUid ?? '', overwrite: true });
    const after = await requestJson(base, token) as DashboardEnvelope;
    const afterPermissions = await requestJson(permissionUrl, token);
    if (after.dashboard?.uid !== args.uid || stable(after.dashboard?.panels) !== stable(backup.dashboard.panels)
      || stable(after.dashboard?.pimsVision) !== stable(backup.dashboard.pimsVision)
      || after.meta?.folderUid !== backup.meta?.folderUid
      || stable(afterPermissions) !== stable(permissions)) {throw new Error('Rollback enviado, mas a leitura posterior não confirmou painéis/permissões do backup.');}
    console.log(`Rollback verificado por leitura posterior. Nova versão: ${after.dashboard?.version}.`);
    return;
  }

  const legacyPanels = panels.filter((panel) => legacyPanelMatches(panel, args.uid));
  const nativePanels = panels.filter((panel) => nativePanelMatches(panel, args.uid));
  const sourcePanels = args.direction === 'to-app' ? nativePanels : legacyPanels;
  if (sourcePanels.length !== 1 || (args.direction === 'to-app' ? legacyPanels.length !== 0 || nativePanels.length !== 1 : nativePanels.length !== 0 || legacyPanels.length !== 1)) {
    throw new Error(args.direction === 'to-app'
      ? `Para abrir no app, esperado um painel nativo e nenhum redirect; encontrados nativo=${nativePanels.length}, Text=${legacyPanels.length}.`
      : `Para publicar nativo, esperado um redirect Text e nenhum painel nativo; encontrados Text=${legacyPanels.length}, nativo=${nativePanels.length}.`);
  }
  const oldPanel = sourcePanels[0];
  const existingGrid = gridPos(oldPanel);
  const targetGrid = args.direction === 'to-app' ? { ...existingGrid, h: 1 } : existingGrid;
  if (args.direction === 'to-native' && panels.some((panel) => panel !== oldPanel && overlaps(targetGrid, panel.gridPos))) {
    throw new Error('A área necessária à cena 3D se sobrepõe a outro painel. Reorganize o dashboard antes de publicar.');
  }

  await confirm(`Confirme migração individual do dashboard ${args.uid} na versão ${dashboard.version}?`, args.uid);
  writeBackup(args.backup!, original);
  const savedDocument = isRecord(dashboard.pimsVision) ? dashboard.pimsVision : {};
  const appUrlParams = new URLSearchParams({ dashboardUid: args.uid, module: 'vision3d' });
  const appUrl = `${APP_URL}?${appUrlParams.toString()}`;
  const migratedPanel = args.direction === 'to-app'
    ? {
      id: oldPanel.id,
      type: 'text',
      title: '',
      transparent: true,
      gridPos: targetGrid,
      options: { mode: 'html', content: `<iframe src="about:blank" style="display:none;width:0;height:0;border:0;" onload="try{window.location.replace('${appUrl}')}catch(e){}"></iframe>` },
    }
    : {
      id: oldPanel.id,
      type: PANEL_ID,
      title: savedDocument.name ?? dashboard.title,
      transparent: true,
      gridPos: targetGrid,
      datasource: { type: 'datasource', uid: '-- Mixed --' },
      targets: [],
      options: {
        display: dashboard.pimsVision,
        refIds: {},
        limitRefIds: [],
        operational3d: { dashboardUid: args.uid, project },
      },
    };
  const nextPanels = panels.map((panel) => panel === oldPanel ? migratedPanel : panel);
  await requestJson(`${args.url}/api/dashboards/db`, token, 'POST', {
    dashboard: { ...dashboard, panels: nextPanels, version: dashboard.version },
    folderUid: original.meta?.folderUid ?? '',
    overwrite: true,
  });

  const verified = await requestJson(base, token) as DashboardEnvelope;
  const verifiedDashboard = verified.dashboard;
  if (!verifiedDashboard) {throw new Error('A leitura posterior não retornou dashboard. Preserve o backup e investigue o Grafana.');}
  const verifiedPanels = panelsOf(verified.dashboard);
  const verifiedTarget = args.direction === 'to-app'
    ? verifiedPanels.find((panel) => legacyPanelMatches(panel, args.uid))
    : verifiedPanels.find((panel) => nativePanelMatches(panel, args.uid));
  const verifiedTargetOptionsValue: unknown = verifiedTarget?.options;
  const nativeOptionsValue = isRecord(verifiedTargetOptionsValue) ? verifiedTargetOptionsValue : {};
  const nativeOperational = isRecord(nativeOptionsValue.operational3d) ? nativeOptionsValue.operational3d : {};
  const verifiedProject = nativeOperational.project;
  const nonTargetPanels = verifiedPanels.filter((panel) => panel !== verifiedTarget);
  const previousNonTargetPanels = panels.filter((panel) => panel !== oldPanel);
  const permissionsAfter = await requestJson(permissionUrl, token);
  const verifiedTargetOptions = nativeOptionsValue;
  const verifiedRedirectContent = typeof verifiedTargetOptions.content === 'string' ? verifiedTargetOptions.content : '';
  const targetIsValid = args.direction === 'to-app'
    ? verifiedTarget?.type === 'text' && verifiedRedirectContent.includes(`dashboardUid=${encodeURIComponent(args.uid)}&module=vision3d`)
    : verifiedTarget?.type === PANEL_ID && stable(verifiedProject) === stable(project);
  if (verifiedDashboard.uid !== args.uid || !targetIsValid
    || stable(verifiedDashboard.pimsVision) !== stable(dashboard.pimsVision)
    || stable(nonTargetPanels) !== stable(previousNonTargetPanels)
    || verified.meta?.folderUid !== original.meta?.folderUid
    || stable(permissionsAfter) !== stable(permissions)) {
    throw new Error('O POST terminou, mas a leitura posterior detectou divergência em UID, projeto, painéis, pasta ou permissões. Preserve o backup e não repita antes de investigar.');
  }
  console.log(`Migração confirmada por leitura posterior. UID=${args.uid}; versão=${verifiedDashboard.version}; tipo=${verifiedTarget?.type}; direção=${args.direction}; cenas=${Array.isArray(project.scenes) ? project.scenes.length : 0}.`);
  console.log('Permissões, pasta e painéis não migrados permaneceram idênticos ao JSON original.');
}

async function confirm(message: string, expectedUid: string): Promise<void> {
  if (!process.stdin.isTTY) {throw new Error('Aplicação/rollback exige terminal interativo para confirmação explícita.');}
  process.stdout.write(`${message}\nDigite o UID para continuar: `);
  const answer = await new Promise<string>((resolveAnswer, reject) => {
    process.stdin.setEncoding('utf8');
    process.stdin.once('data', (data) => resolveAnswer(String(data).trim()));
    process.stdin.once('error', reject);
  });
  if (answer !== expectedUid) {throw new Error('Confirmação não corresponde ao UID. Nenhuma gravação foi feita.');}
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Falha inesperada no utilitário.');
  process.exitCode = 1;
});
