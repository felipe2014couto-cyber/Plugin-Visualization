import { ProgrammingDialog, ProgrammingExpandButton } from '../../programming/ProgrammingDialog';
import { useProgrammingHistory } from '../../programming/useProgrammingHistory';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { useStyles2 } from '@grafana/ui';
import { createDisplayDocument } from '../../display';
import type { DisplayDocument } from '../../display/displayDocument';
import { collectDisplayDataBindings } from '../../display/displayDataExport';
import { appendProgramming, createProgramming, PROGRAMMING_TYPE, type ProgrammingElement } from '../../display/createProgramming';
import { DisplayEditor } from '../../display/components/DisplayEditor';
import {
  DisplayEditorMode,
  PiPointDropSymbolType,
  type LoadTrendSeriesForRange,
} from '../../display/components/DisplayEditor/DisplayEditor';
import {
  checkPiConnection,
  getPiPointCurrentValue,
  getPiPointRawCurrentValue,
  getPiPointDatabaseLimits,
  getPiPointDigitalStates,
  getPiPointsCurrentValues,
  searchPiPointsWithStatus,
  getPiTrendsHistoryForRange,
  getPiTrendsPlotDataForRange,
  getPiTrendsPreviewForRange,
  getPiTrendsRecordedHistoryForRange,
  createProgressiveTrendLoader,
  type PiConnectionState,
  type PiPointSearchResult,
  type PiTrendSeries,
  type PiTrendSeriesResult,
  type PiTrendTimeRange,
  TREND_PREVIEW_DURATION_MS,
  type ProgressiveTrendLoader,
} from '../../pi';
import { appendTrendSnapshot, canAppendTrendSnapshot } from '../../pi/incrementalTrend';
import { PiPointSearch } from '../../pi/PiPointSearch';
import { createPiPointBinding, isStatePiPointBinding } from '../../pi/piPointBinding';
import type { LoadTrendSeries } from '../../display/runtime/trendRuntime';
import { TimeRangeBar } from '../TimeRangeBar';
import { createDefaultProgrammingDocument, DEFAULT_PROGRAMMING_DOCUMENT, type ProgrammingDocument, type ProgrammingQueryReference } from '../../programming/ProgrammingTypes';
import { cacheProgrammingSipResult, clearCachedProgrammingSipResult, useProgrammingSip } from '../../programming/useProgrammingSip';
import { createSqlTable, SQL_TABLE_TYPE, type SqlTableElement } from '../../display/createSqlTable';
import type { OracleQueryResponse } from '../SqlQuery/oracleApi';
import { createDefaultTimeSelection, getRefreshIntervalMs, moveTimeSelectionToNow, REFRESH_INTERVAL_OPTIONS, resolveTimeSelection } from '../../time/timeRange';
import { visualizationThemeDark, visualizationThemeLight } from '../../display/visualizationTheme';
import {
  DashboardWriteConflictError,
  hasDashboardTitleConflict,
  isGrafanaUserAuthenticated,
  getPimsVisionStorageContext,
  loadPimsVisionDashboard,
  loadPimsVisionFolders,
  migrateLegacy3DDashboard,
  savePimsVisionDashboard,
  type Legacy3DDashboardBackup,
  type GrafanaDashboardFolder,
} from '../../grafana/dashboardPersistence';
import { cloneSceneProjectForSaveAs, serializeSceneProject, type SceneProjectDocument } from '../../vision3d/scene/SceneProject';
import { getProjectDraftKey, serializeProjectDraftEnvelope } from '../../vision3d/scene/ProjectDraftPersistence';
import { createDisplayShareLink } from '../../grafana/nativeShareLink';
import { mergePersistableDocumentChanges, serializePersistableDocument } from './unsavedChanges';
import { LibraryPanel } from '../Library/LibraryPanel';
import { CalculationsPanel } from '../Calculations/CalculationsPanel';
import { PiChatPopover, PiChatIcon } from '../PiChat';

export async function loadFinalTrendForRange(
  bindings: Parameters<LoadTrendSeriesForRange>[0],
  range: Parameters<LoadTrendSeriesForRange>[1],
  options: NonNullable<Parameters<LoadTrendSeriesForRange>[3]>,
): Promise<Record<string, PiTrendSeriesResult>> {
  const stateBindings = bindings.filter(isStatePiPointBinding);
  const numericBindings = bindings.filter((binding) => !isStatePiPointBinding(binding));
  const [plotDataResults, stateResults] = await Promise.all([
    getPiTrendsPlotDataForRange(numericBindings, range, options),
    getPiTrendsRecordedHistoryForRange(stateBindings, range, { ...options, includeOutside: true }),
  ]);
  const failedPlotBindings = numericBindings.filter((binding) => (
    !binding.webId || isEmptyOrFailedTrendResult(plotDataResults[getTrendBindingCacheKey(binding)])
  ));
  const fallbackResults = failedPlotBindings.length > 0
    ? await getPiTrendsRecordedHistoryForRange(
        failedPlotBindings,
        range,
        { ...options, includeOutside: true },
      )
    : {};
  const results = { ...plotDataResults, ...stateResults, ...fallbackResults };
  if (!isRangeAtNow(range)) {
    return results;
  }
  const emptyStateBindings = bindings.filter((binding) => {
    const result = results[getTrendBindingCacheKey(binding)];
    const states = result?.status === 'success' ? result.series.states ?? [] : [];
    return result?.status === 'success'
      && result.series.points.length === 0
      && (states.length === 0 || isUnresolvedTrendState(states[states.length - 1].value));
  });
  if (emptyStateBindings.length === 0) {
    return results;
  }
  try {
    const currentValues = await getPiPointsCurrentValues(emptyStateBindings);
    const resolvedStates = await Promise.all(emptyStateBindings.map(async (binding) => {
      const key = getTrendBindingCacheKey(binding);
      const current = currentValues[key];
      let state = current?.status === 'success' ? currentStateName(current.value.value) : undefined;
      if ((!state || isUnresolvedTrendState(state)) && binding.webId) {
        try {
          state = currentStateName((await getPiPointRawCurrentValue(binding)).value);
        } catch {
          // Mantém o resultado histórico quando o recurso raw não está disponível.
        }
      }
      return { binding, state };
    }));
    for (const { binding, state } of resolvedStates) {
      const key = getTrendBindingCacheKey(binding);
      if (!state) {
        continue;
      }
      const existing = results[key];
      if (existing?.status !== 'success') {
        continue;
      }
      results[key] = {
        status: 'success',
        series: {
          ...existing.series,
          states: [{ time: range.to, value: state }],
        },
      };
    }
  } catch {
    // A tendência histórica continua válida quando a leitura atual falha.
  }
  return results;
}

function isRangeAtNow(range: PiTrendTimeRange): boolean {
  const distance = Date.now() - range.to;
  return distance >= -60_000 && distance <= 5 * 60_000;
}

function currentStateName(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value.trim() || undefined;
  }
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const structured = value as { Name?: unknown; Value?: unknown };
  if (typeof structured.Name === 'string' && structured.Name.trim()) {
    return structured.Name;
  }
  return typeof structured.Value === 'string' && structured.Value.trim() ? structured.Value : undefined;
}

function isUnresolvedTrendState(value: string): boolean {
  return /^-+$/.test(value.trim());
}

function isEmptyOrFailedTrendResult(result: PiTrendSeriesResult | undefined): boolean {
  return !result
    || result.status === 'error'
    || (result.series.points.length === 0 && (result.series.states?.length ?? 0) === 0);
}

const MiniSheetsPanel = React.lazy(async () => {
  const module = await import('../MiniSheets/MiniSheetsPanel');
  return { default: module.MiniSheetsPanel };
});
const SqlQueryPanel = React.lazy(async () => {
  const module = await import('../SqlQuery/SqlQueryPanel');
  return { default: module.SqlQueryPanel };
});
const ProgrammingPanel = React.lazy(async () => {
  const module = await import('../../programming/ProgrammingModule');
  return { default: module.ProgrammingPanel };
});
const Vision3DEditor = React.lazy(async () => {
  const module = await import('../../vision3d/components/Vision3DEditor');
  return { default: module.Vision3DEditor };
});
const OperationalSceneViewer = React.lazy(async () => {
  const module = await import('../../vision3d/components/OperationalSceneViewer');
  return { default: module.OperationalSceneViewer };
});

export type VisualizationTheme = 'dark' | 'light';

export const VISUALIZATION_THEME_STORAGE_KEY = 'aperam-visualization-theme';

type AuthenticationState = 'checking' | 'authenticated' | 'unauthenticated';
type DashboardLoadState = 'idle' | 'loading' | 'loaded' | 'not-found' | 'error';
type ActiveModule = 'visualization' | 'sheets' | 'sql-query' | 'programming' | 'vision3d';
type AssetsTab = 'assets' | 'library' | 'calculations';
type ProgrammingSession =
  | { mode: 'create'; revision: number }
  | { mode: 'edit'; elementId: string; revision: number };

// Removed SqlDashboardTableState

function getInitialTheme(): VisualizationTheme {
  try {
    return globalThis.localStorage?.getItem(VISUALIZATION_THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/**
 * Grafana adds the `kiosk` query parameter when a dashboard is opened in
 * kiosk/TV mode (for example `?kiosk` or `?kiosk=tv`).  Keep this detection
 * local to the app so the normal editor remains unchanged outside kiosk mode.
 */
function isGrafanaKioskMode(): boolean {
  try {
    const search = globalThis.location?.search ?? '';
    return new URLSearchParams(search).has('kiosk');
  } catch {
    return false;
  }
}

function getDashboardUidFromLocation(): string | undefined {
  const uid = new URLSearchParams(globalThis.location?.search ?? '').get('dashboardUid');
  return uid?.trim() || undefined;
}

function getInitialActiveModule(): ActiveModule {
  return new URLSearchParams(globalThis.location?.search ?? '').get('module') === 'vision3d' ? 'vision3d' : 'visualization';
}

const DISPLAY_CACHE_KEY_PREFIX = 'aperam-visualization-dashboard:';

function getCachedDashboardDocument(uid: string): DisplayDocument | undefined {
  try {
    const raw = globalThis.sessionStorage?.getItem(`${DISPLAY_CACHE_KEY_PREFIX}${encodeURIComponent(uid)}`);
    if (!raw) {
      return undefined;
    }
    const document = JSON.parse(raw) as Partial<DisplayDocument>;
    return Array.isArray(document.elements) && document.surface && typeof document.name === 'string'
      ? document as DisplayDocument
      : undefined;
  } catch {
    return undefined;
  }
}

function cacheDashboardDocument(uid: string, document: DisplayDocument): void {
  try {
    globalThis.sessionStorage?.setItem(
      `${DISPLAY_CACHE_KEY_PREFIX}${encodeURIComponent(uid)}`,
      JSON.stringify(document),
    );
  } catch {
    // The dashboard API remains the source of truth when session storage is unavailable.
  }
}

function downloadDashboardDocument(document: DisplayDocument, suffix: 'local' | 'servidor'): void {
  const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = globalThis.document.createElement('a');
  link.href = url; link.download = `dashboard-${suffix}-${Date.now()}.json`; link.click();
  URL.revokeObjectURL(url);
}

function downloadLegacyDashboardBackup(uid: string, backup: Legacy3DDashboardBackup): void {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_');
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = globalThis.document.createElement('a');
  link.href = url;
  link.download = `dashboard-${safeUid}-before-3d-migration-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getProgrammingPiPointKey(point: PiPointSearchResult): string {
  return point.webId ?? `${point.dataSourceUid ?? ''}\u0000${point.path ?? ''}\u0000${point.name}`;
}

function queryReferenceToPiPoint(reference: ProgrammingQueryReference): PiPointSearchResult {
  return {
    name: reference.name,
    path: `\\${reference.binding.serverPath}\\${reference.binding.pointName}`,
    dataSourceUid: reference.binding.dataSourceUid,
    webId: reference.binding.webId,
    pointType: reference.binding.pointType,
    engineeringUnit: reference.unit,
  };
}

function piPointToQueryReference(point: PiPointSearchResult): ProgrammingQueryReference | undefined {
  const binding = createPiPointBinding(point);
  return binding ? { name: point.name, binding, ...(point.engineeringUnit ? { unit: point.engineeringUnit } : {}) } : undefined;
}

function getDocumentWithProgrammingDraft(document: DisplayDocument, editingElementId: string | null, draft: ProgrammingDocument): DisplayDocument {
  if (!editingElementId) {
    return document;
  }
  return {
    ...document,
    elements: document.elements.map((element) => element.id === editingElementId && element.type === PROGRAMMING_TYPE
      ? {
        ...element,
        properties: {
          ...element.properties,
          html: draft.html,
          css: draft.css,
          javascript: draft.javascript,
          transparentBackground: draft.transparentBackground,
          query: (draft.query ?? []).map((item) => ({ ...item, binding: { ...item.binding } })),
        },
      }
      : element),
  };
}

function restoreDashboardTimeSelection(savedTime?: DisplayDocument['timeSelection']) {
  if (typeof savedTime?.startExpression === 'string' && typeof savedTime.endExpression === 'string') {
    return resolveTimeSelection(savedTime.startExpression, savedTime.endExpression) ?? createDefaultTimeSelection();
  }
  return createDefaultTimeSelection();
}

export function App() {
  const styles = useStyles2(getStyles);
  const [authenticationState, setAuthenticationState] = useState<AuthenticationState>('checking');
  const [activeModule, setActiveModule] = useState<ActiveModule>(getInitialActiveModule);
  const [piChatOpen, setPiChatOpen] = useState(false);
  // Carrega os modulos secundarios somente no primeiro acesso e os mantem
  // montados depois disso para preservar sessoes e rascunhos ao alternar abas.
  const loadedModulesRef = useRef(new Set<ActiveModule>(['visualization']));
  loadedModulesRef.current.add(activeModule);
  // Sql tables are now managed within DisplayDocument
  const initialDashboardUid = getDashboardUidFromLocation();
  const cachedDashboardDocument = initialDashboardUid ? getCachedDashboardDocument(initialDashboardUid) : undefined;
  const [document, setDocument] = useState(() => cachedDashboardDocument ?? createDisplayDocument({ name: 'Visualization' }));
  const documentRef = useRef(document);
  documentRef.current = document;
  const [serverProjectBaseline, setServerProjectBaseline] = useState<SceneProjectDocument | undefined>(() => cachedDashboardDocument?.vision3dProject);
  const [storageContext, setStorageContext] = useState('context-unavailable');
  const [dashboardVersion, setDashboardVersion] = useState<number | undefined>();
  // A cached dashboard is untrusted until Grafana confirms its permissions.
  const [dashboardCanEdit, setDashboardCanEdit] = useState(() => !cachedDashboardDocument);
  const [dashboardLoadRevision, setDashboardLoadRevision] = useState(0);
  const [dashboardLoadConflict, setDashboardLoadConflict] = useState<{ uid: string; localDocument: DisplayDocument; serverDocument: DisplayDocument; serverVersion?: number; fields: string[] }>();
  const [vision3DDraftStatus, setVision3DDraftStatus] = useState<'none' | 'local' | 'conflict' | 'recovery' | 'error'>('none');
  const [selectedElementIds, setSelectedElementIds] = useState<string[]>([]);
  const [piConnection, setPiConnection] = useState<PiConnectionState>({ status: 'checking' });
  const [selectedPiPoint, setSelectedPiPoint] = useState<PiPointSearchResult | null>(null);
  const [editorMode, setEditorMode] = useState<DisplayEditorMode>('edit');
  const [dropSymbolType, setDropSymbolType] = useState<PiPointDropSymbolType>('trend');
  const [timeSelection, setTimeSelection] = useState(() => restoreDashboardTimeSelection(cachedDashboardDocument?.timeSelection));
  const [refreshInterval, setRefreshInterval] = useState<string>('adaptativa');
  const [refreshCount, setRefreshCount] = useState<number>(0);
  const [programmingDraft, setProgrammingDraft] = useState<ProgrammingDocument>(DEFAULT_PROGRAMMING_DOCUMENT);
  const [programmingApplied, setProgrammingApplied] = useState<ProgrammingDocument>(DEFAULT_PROGRAMMING_DOCUMENT);
  const [programmingSession, setProgrammingSession] = useState<ProgrammingSession>({ mode: 'create', revision: 0 });
  const editingProgrammingElementId = programmingSession.mode === 'edit' ? programmingSession.elementId : null;
  const effectiveDocumentRef = useRef(document);
  effectiveDocumentRef.current = getDocumentWithProgrammingDraft(document, editingProgrammingElementId, programmingDraft);
  const programmingSipRuntime = useProgrammingSip(programmingDraft.sip, {
    automatic: false,
    range: { from: timeSelection.range.from, to: timeSelection.range.to },
    sessionKey: programmingSession.revision,
  });
  const clearProgrammingSip = programmingSipRuntime.clear;
  const [programmingPiPoints, setProgrammingPiPoints] = useState<PiPointSearchResult[]>([]);
  const [isProgrammingPiSearchOpen, setIsProgrammingPiSearchOpen] = useState(true);
  const [programmingQueryExpanded, setProgrammingQueryExpanded] = useState(false);
  const [isProgrammingPiFiltersOpen, setIsProgrammingPiFiltersOpen] = useState(false);
  const kioskMode = isGrafanaKioskMode();
  const displayPiPointCount = useMemo(() => collectDisplayDataBindings(document).length, [document]);

  const commitProgrammingDraft = useCallback((next: ProgrammingDocument) => {
    setProgrammingDraft(next);
    setDocument((current) => editingProgrammingElementId
      ? current
      : { ...current, programming: next });
  }, [editingProgrammingElementId]);

  const handleProgrammingEdit = useCallback((elementId: string) => {
    const element = document.elements.find((candidate) => candidate.id === elementId && candidate.type === PROGRAMMING_TYPE) as ProgrammingElement | undefined;
    if (!element) return;
    const next: ProgrammingDocument = {
      type: 'programming',
      html: element.properties.html,
      css: element.properties.css,
      javascript: element.properties.javascript,
      lastValue: element.properties.lastValue,
      transparentBackground: element.properties.transparentBackground,
      sip: element.properties.sip ? { ...element.properties.sip, params: { ...(element.properties.sip.params ?? {}) } } : undefined,
      query: element.properties.query.map((item) => ({
        name: item.name,
        binding: { ...item.binding },
        ...(item.unit ? { unit: item.unit } : {}),
      })),
    };
    clearProgrammingSip();
    setProgrammingSession((current) => ({ mode: 'edit', elementId, revision: current.revision + 1 }));
    setProgrammingDraft(next);
    setProgrammingApplied(next);
    setProgrammingPiPoints(next.query?.map(queryReferenceToPiPoint) ?? []);
    setProgrammingSelection(undefined);
    setProgrammingTagList('');
    setProgrammingTagImportMessage('');
    setActiveModule('programming');
    setIsAssetsPanelOpen(true);
  }, [clearProgrammingSip, document.elements]);

  const handleProgrammingApply = useCallback(() => {
    setProgrammingApplied(programmingDraft);
    if (!editingProgrammingElementId) return;
    if (programmingDraft.sip?.enabled) {
      cacheProgrammingSipResult(editingProgrammingElementId, programmingDraft.sip, programmingSipRuntime.queryKey, programmingSipRuntime.data, timeSelection.range);
    } else {
      clearCachedProgrammingSipResult(editingProgrammingElementId);
    }
    setDocument((current) => ({
      ...current,
      elements: current.elements.map((element) => element.id === editingProgrammingElementId && element.type === PROGRAMMING_TYPE
        ? {
          ...element,
          properties: {
            ...element.properties,
            html: programmingDraft.html,
            css: programmingDraft.css,
            javascript: programmingDraft.javascript,
            lastValue: programmingDraft.lastValue,
            transparentBackground: programmingDraft.transparentBackground,
            sip: programmingDraft.sip ? { ...programmingDraft.sip, params: { ...(programmingDraft.sip.params ?? {}) } } : undefined,
            query: (programmingDraft.query ?? []).map((item) => ({ ...item, binding: { ...item.binding } })),
          },
        }
        : element),
    }));
  }, [editingProgrammingElementId, programmingDraft, programmingSipRuntime.data, programmingSipRuntime.queryKey, timeSelection.range]);

  const updateProgrammingQuery = useCallback((points: PiPointSearchResult[]) => {
    const query = points.flatMap((point) => {
      const reference = piPointToQueryReference(point);
      return reference ? [reference] : [];
    });
    setProgrammingPiPoints(points);
    commitProgrammingDraft({ ...programmingDraft, query });
  }, [commitProgrammingDraft, programmingDraft]);

  const [programmingTagList, setProgrammingTagList] = useState('');
  const [programmingTagImportRunning, setProgrammingTagImportRunning] = useState(false);
  const [programmingTagImportMessage, setProgrammingTagImportMessage] = useState('');
  const programmingQueryContext = JSON.stringify([getDashboardUidFromLocation(), programmingSession.revision, editingProgrammingElementId]);
  const [programmingSelection, setProgrammingSelection] = useState<{ context: string; keys: string[] }>();
  const selectedProgrammingTags = new Set(programmingSelection?.context === programmingQueryContext ? programmingSelection.keys : []);
  const selectedProgrammingCount = programmingPiPoints.filter((point) => selectedProgrammingTags.has(getProgrammingPiPointKey(point))).length;
  const setSelectedProgrammingTags = (keys: string[]) => setProgrammingSelection({ context: programmingQueryContext, keys });
  const removeProgrammingTags = (keys: ReadonlySet<string>) => {
    updateProgrammingQuery(programmingPiPoints.filter((point) => !keys.has(getProgrammingPiPointKey(point))));
    setSelectedProgrammingTags([...selectedProgrammingTags].filter((key) => !keys.has(key)));
  };

  const latestProgrammingQuery = useRef({ programmingQueryContext, programmingPiPoints, updateProgrammingQuery });
  latestProgrammingQuery.current = { programmingQueryContext, programmingPiPoints, updateProgrammingQuery };

  const importProgrammingTags = async () => {
    const names = new Map<string, string>();
    for (const line of programmingTagList.split(/\r?\n/)) {
      const name = line.trim();
      if (name) {
        names.set(name.toLowerCase(), name);
      }
    }
    setProgrammingTagImportRunning(true);
    setProgrammingTagImportMessage('');
    try {
      const resolved: PiPointSearchResult[] = [];
      const failures: string[] = [];
      for (const [key, name] of names) {
        if (latestProgrammingQuery.current.programmingQueryContext !== programmingQueryContext) {
          return;
        }
        try {
          const response = await searchPiPointsWithStatus({ term: name, limit: 20 });
          const matches = new Map(response.results
            .filter((point) => point.name.toLowerCase() === key && piPointToQueryReference(point))
            .map((point) => [getProgrammingPiPointKey(point), point]));
          const [match] = matches.values();
          if (matches.size === 1 && !response.hasMore && match) {
            resolved.push(match);
          } else {
            failures.push(`${name} (${matches.size > 1 || response.hasMore ? 'busca ambígua' : 'não encontrada'})`);
          }
        } catch {
          failures.push(`${name} (falha na busca)`);
        }
      }
      const latest = latestProgrammingQuery.current;
      if (latest.programmingQueryContext !== programmingQueryContext) {
        return;
      }
      const points = new Map(latest.programmingPiPoints.map((point) => [getProgrammingPiPointKey(point), point]));
      const previousCount = points.size;
      for (const point of resolved) {
        const key = getProgrammingPiPointKey(point);
        if (!points.has(key)) {
          points.set(key, point);
        }
      }
      if (points.size > previousCount) {
        latest.updateProgrammingQuery([...points.values()]);
      }
      setProgrammingTagImportMessage(
        `${points.size - previousCount} tag(s) adicionada(s). ${resolved.length - (points.size - previousCount)} já na Query.` +
        (failures.length ? ` Pendências: ${failures.join('; ')}.` : '')
      );
    } finally {
      if (latestProgrammingQuery.current.programmingQueryContext === programmingQueryContext) {
        setProgrammingTagImportRunning(false);
      }
    }
  };

  const startNewProgramming = useCallback(() => {
    if (JSON.stringify(programmingDraft) !== JSON.stringify(programmingApplied)
      && !window.confirm('Há alterações de Programming ainda não aplicadas. Descartá-las e iniciar um novo Programming?')) {
      return false;
    }
    clearProgrammingSip();
    const next = createDefaultProgrammingDocument();
    setProgrammingSession((current) => ({ mode: 'create', revision: current.revision + 1 }));
    setProgrammingDraft(next);
    setProgrammingApplied(next);
    setDocument((current) => ({ ...current, programming: next }));
    setProgrammingPiPoints([]);
    setProgrammingSelection(undefined);
    setProgrammingTagList('');
    setProgrammingTagImportRunning(false);
    setProgrammingTagImportMessage('');
    setIsProgrammingPiSearchOpen(true);
    setProgrammingQueryExpanded(false);
    setIsProgrammingPiFiltersOpen(false);
    setActiveModule('programming');
    setIsAssetsPanelOpen(true);
    return true;
  }, [clearProgrammingSip, programmingApplied, programmingDraft]);

  const handleManualRefresh = useCallback(() => {
    setTimeSelection((current) => (current.endExpression === '*' ? moveTimeSelectionToNow(current) : current));
    setRefreshCount((count) => count + 1);
  }, []);

  useEffect(() => {
    let ms = getRefreshIntervalMs(refreshInterval);
    
    if (refreshInterval === 'adaptativa') {
      const pointsCount = Math.max(displayPiPointCount, programmingPiPoints.length);
      if (pointsCount <= 20) {
        ms = 5000;
      } else if (pointsCount <= 50) {
        ms = 10000;
      } else if (pointsCount <= 100) {
        ms = 25000;
      } else {
        ms = 60000;
      }
    }

    if (ms <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setTimeSelection((current) => (current.endExpression === '*' ? moveTimeSelectionToNow(current) : current));
      setRefreshCount((count) => count + 1);
    }, ms);
    return () => clearInterval(timer);
  }, [displayPiPointCount, refreshInterval, programmingPiPoints.length]);
  const [isAssetsPanelOpen, setIsAssetsPanelOpen] = useState(true);
  const [assetsTab, setAssetsTab] = useState<AssetsTab>('assets');
  const loadedAssetsTabsRef = useRef(new Set<AssetsTab>(['assets']));
  loadedAssetsTabsRef.current.add(assetsTab);
  const [openCalculationId, setOpenCalculationId] = useState<string>();
  const [isPiPointFiltersOpen, setIsPiPointFiltersOpen] = useState(false);
  const [isPiSearchOpen, setIsPiSearchOpen] = useState(true);
  const [visualizationTheme, setVisualizationTheme] = useState<VisualizationTheme>(getInitialTheme);
  const [presentationMode, setPresentationMode] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && presentationMode) {
        setPresentationMode(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [presentationMode]);
  const [dashboardUid, setDashboardUid] = useState<string | undefined>(getDashboardUidFromLocation);
  const [dashboardLoadState, setDashboardLoadState] = useState<DashboardLoadState>(() => (
    cachedDashboardDocument ? 'loaded' : getDashboardUidFromLocation() ? 'loading' : 'idle'
  ));
  const [folders, setFolders] = useState<GrafanaDashboardFolder[]>([]);
  const [selectedFolderUid, setSelectedFolderUid] = useState('');
  const [isSaveDialogOpen, setIsSaveDialogOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveFolderUid, setSaveFolderUid] = useState('');
  const [saveFolderSearch, setSaveFolderSearch] = useState('');
  const [expandedFolderUids, setExpandedFolderUids] = useState<string[]>([]);
  const [saveValidationError, setSaveValidationError] = useState('');
  const [sharingDisplay, setSharingDisplay] = useState(false);
  const [dashboardNeeds3dPanelMigration, setDashboardNeeds3dPanelMigration] = useState(false);
  const [dashboardMigrationState, setDashboardMigrationState] = useState<'idle' | 'running' | 'success' | 'error' | 'conflict'>('idle');
  const [dashboardMigrationMessage, setDashboardMigrationMessage] = useState('');

  const handleShareDisplay = useCallback(async () => {
    if (!dashboardUid || sharingDisplay) return;
    if (!window.confirm('Qualquer pessoa com o link poderá visualizar os elementos e dados salvos desta tela. Criar ou atualizar o link público?')) return;
    setSharingDisplay(true);
    try {
      const link = await createDisplayShareLink(dashboardUid);
      window.prompt('Copie o link público do Grafana:', link);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'Não foi possível gerar o link. Confira sua permissão de compartilhamento no Grafana.');
    } finally {
      setSharingDisplay(false);
    }
  }, [dashboardUid, sharingDisplay]);

  const handleMigrateLegacy3DDashboard = useCallback(async () => {
    if (!dashboardUid || !dashboardCanEdit || !dashboardNeeds3dPanelMigration || dashboardMigrationState === 'running') {return;}
    setDashboardMigrationState('running');
    setDashboardMigrationMessage('');
    try {
      const migrated = await migrateLegacy3DDashboard(dashboardUid, dashboardVersion,
        (backup) => downloadLegacyDashboardBackup(dashboardUid, backup));
      setDashboardVersion(migrated.version ?? (dashboardVersion === undefined ? undefined : dashboardVersion + 1));
      setDashboardNeeds3dPanelMigration(false);
      setDashboardMigrationState('success');
      setDashboardMigrationMessage('Painel operacional 3D atualizado. O JSON original foi baixado antes da migração.');
    } catch (error) {
      const conflict = error instanceof DashboardWriteConflictError;
      setDashboardMigrationState(conflict ? 'conflict' : 'error');
      setDashboardMigrationMessage(conflict
        ? 'O dashboard mudou no servidor. Recarregue a versão atual antes de migrar.'
        : error instanceof Error ? error.message : 'Não foi possível migrar o dashboard 3D.');
    }
  }, [dashboardCanEdit, dashboardMigrationState, dashboardNeeds3dPanelMigration, dashboardUid, dashboardVersion]);

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'saved-dirty' | 'error' | 'conflict'>('idle');

  const baselineDocumentFingerprintRef = useRef<string>(
    serializePersistableDocument(cachedDashboardDocument ?? document)
  );

  const hasUnsavedChanges = useMemo(() => {
    const effectiveDocument = getDocumentWithProgrammingDraft(document, editingProgrammingElementId, programmingDraft);
    const currentFingerprint = serializePersistableDocument(effectiveDocument);
    return currentFingerprint !== baselineDocumentFingerprintRef.current;
  }, [document, editingProgrammingElementId, programmingDraft]);

  useEffect(() => {
    if (!hasUnsavedChanges || isGrafanaKioskMode()) {
      return;
    }

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [hasUnsavedChanges]);

  // Every module uses the same toggle behavior: clicking the active module
  // hides/shows its sidebar, while switching modules opens the new sidebar.
  const handleModuleToggle = useCallback((module: ActiveModule) => {
    if (activeModule === module) {
      if (module === 'visualization') {setIsAssetsPanelOpen((open) => !open);}
      return;
    }
    setActiveModule(module);
    setIsAssetsPanelOpen(true);
  }, [activeModule]);
  const handleProgrammingModuleToggle = useCallback(() => {
    handleModuleToggle('programming');
  }, [handleModuleToggle]);
  // sqlTableIdRef is no longer needed
  const progressiveTrendLoaderRef = useRef<ProgressiveTrendLoader>();
  const trendSeriesCacheRef = useRef(new Map<string, { range: PiTrendTimeRange; series: PiTrendSeries }>());
  if (!progressiveTrendLoaderRef.current) {
    progressiveTrendLoaderRef.current = createProgressiveTrendLoader(
      (bindings, range, options) => getPiTrendsHistoryForRange(bindings, range, options),
      (bindings, range, options) => getPiTrendsPreviewForRange(bindings, range, options),
    );
  }
  const progressiveTrendLoader = progressiveTrendLoaderRef.current;
  const resolveCalculationPiPoint = useCallback(async (name: string): Promise<PiPointSearchResult | undefined> => {
    const response = await searchPiPointsWithStatus({ term: name, limit: 20 });
    const exactMatch = response.results.find((result) => result.name.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0);
    return exactMatch ?? (response.results.length === 1 ? response.results[0] : undefined);
  }, []);

  useEffect(() => {
    let active = true;

    isGrafanaUserAuthenticated().then((authenticated) => {
      if (active) {
        setAuthenticationState(authenticated ? 'authenticated' : 'unauthenticated');
      }
    });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (authenticationState !== 'authenticated') {return undefined;}
    let active = true;
    getPimsVisionStorageContext().then((context) => {if (active) {setStorageContext(context);}}).catch(() => {if (active) {setStorageContext('context-unavailable');}});
    return () => {active = false;};
  }, [authenticationState]);

  useEffect(() => {
    if (authenticationState !== 'authenticated') {
      return;
    }

    let active = true;
    loadPimsVisionFolders()
      .then((availableFolders) => {
        if (active) {
          setFolders(availableFolders);
        }
      })
      .catch(() => {
        if (active) {
          setFolders([]);
        }
      });

    return () => {
      active = false;
    };
  }, [authenticationState]);

  useEffect(() => {
    if (authenticationState !== 'authenticated') {
      return;
    }

    let active = true;

    checkPiConnection().then((connection) => {
      if (active) {
        setPiConnection(connection);
      }
    });

    return () => {
      active = false;
    };
  }, [authenticationState]);

  useEffect(() => {
    if (authenticationState !== 'authenticated') {
      return;
    }

    const uid = getDashboardUidFromLocation();
    if (!uid) {
      setDashboardLoadState('idle');
      return;
    }

    let active = true;
    const cachedDocument = getCachedDashboardDocument(uid);
    if (cachedDocument) {
      setDashboardLoadState('loaded');
    } else {
      setDashboardLoadState('loading');
    }
    const requestDocument = effectiveDocumentRef.current;
    const requestDocumentFingerprint = serializePersistableDocument(requestDocument);
    loadPimsVisionDashboard(uid)
      .then((savedDocument) => {
        if (!active) {
          return;
        }
        if (getDashboardUidFromLocation() !== uid) {return;}
        if (!savedDocument) {
          setDashboardLoadState('not-found');
          return;
        }
        const latestDocument = effectiveDocumentRef.current;
        const changedDuringLoad = serializePersistableDocument(latestDocument) !== requestDocumentFingerprint;
        let loadedDocument = savedDocument.document;
        let mergeConflicts: string[] = [];
        if (changedDuringLoad && cachedDocument) {
          const merge = mergePersistableDocumentChanges(cachedDocument, latestDocument, savedDocument.document);
          loadedDocument = merge.document;
          mergeConflicts = merge.conflicts;
        } else if (changedDuringLoad) {
          mergeConflicts = ['document'];
        }
        if (mergeConflicts.length) {
          setDashboardLoadConflict({ uid, localDocument: latestDocument, serverDocument: savedDocument.document, serverVersion: savedDocument.version, fields: mergeConflicts });
          setSaveState('conflict');
          try {globalThis.sessionStorage?.setItem(`${DISPLAY_CACHE_KEY_PREFIX}${encodeURIComponent(uid)}:conflict-local:${Date.now()}`, JSON.stringify(latestDocument));} catch { /* versões também permanecem em memória e o editor 3D mantém seu rascunho */ }
          setDocument(latestDocument);
        } else {
          setDashboardLoadConflict(undefined);
          setDocument(loadedDocument);
          setSaveState(serializePersistableDocument(loadedDocument) === serializePersistableDocument(savedDocument.document) ? 'saved' : 'saved-dirty');
          if (loadedDocument.programming && editingProgrammingElementId === null && JSON.stringify(loadedDocument.programming) !== JSON.stringify(programmingDraft)) {
            setProgrammingDraft(loadedDocument.programming); setProgrammingApplied(loadedDocument.programming);
            setProgrammingPiPoints((loadedDocument.programming.query ?? []).map(queryReferenceToPiPoint));
          }
        }
        setServerProjectBaseline(savedDocument.document.vision3dProject);
        if (!changedDuringLoad) {
          setTimeSelection(restoreDashboardTimeSelection(savedDocument.document.timeSelection));
          clearProgrammingSip();
          setProgrammingSession((current) => ({ mode: 'create', revision: current.revision + 1 }));
        }
        cacheDashboardDocument(uid, savedDocument.document);
        baselineDocumentFingerprintRef.current = serializePersistableDocument(savedDocument.document);
        if (!changedDuringLoad) {
          const savedProgramming = savedDocument.document.programming;
          if (savedProgramming) {
            setProgrammingDraft(savedProgramming);
            setProgrammingApplied(savedProgramming);
            setProgrammingPiPoints((savedProgramming.query ?? []).map(queryReferenceToPiPoint));
          } else {
            const next = createDefaultProgrammingDocument();
            setProgrammingDraft(next);
            setProgrammingApplied(next);
            setProgrammingPiPoints([]);
          }
        }
        if (!changedDuringLoad) {setProgrammingSelection(undefined);}
        setDashboardUid(uid);
        setActiveModule(loadedDocument.vision3dProject || savedDocument.document.vision3dProject ? 'vision3d' : 'visualization');
        setDashboardVersion(savedDocument.version);
        setDashboardCanEdit(savedDocument.canEdit === true);
        setDashboardNeeds3dPanelMigration(savedDocument.needs3dPanelMigration === true);
        setDashboardMigrationState('idle');
        setDashboardMigrationMessage('');
        setDashboardLoadRevision((revision) => revision + 1);
        setSelectedFolderUid(savedDocument.folderUid);
        setDashboardLoadState('loaded');
      })
      .catch(() => {
        if (active) {
          setDashboardLoadState(cachedDocument ? 'loaded' : 'error');
        }
      });

    return () => {
      active = false;
    };
  }, [authenticationState, clearProgrammingSip]);

  useEffect(() => {
    try {
      globalThis.localStorage?.setItem(VISUALIZATION_THEME_STORAGE_KEY, visualizationTheme);
    } catch {
      // The selected theme still works for the current session when storage is unavailable.
    }
  }, [visualizationTheme]);

  const rangeFrom = timeSelection.range.from;
  const rangeTo = timeSelection.range.to;
  const loadTrendForRange = useCallback<LoadTrendSeriesForRange>(
    async (bindings, range, publishUpdate, options) => {
      if (options?.mode === 'final-only') {
        return loadFinalTrendForRange(bindings, range, options);
      }
      const stateBindings = bindings.filter(isStatePiPointBinding);
      const numericBindings = bindings.filter((binding) => !isStatePiPointBinding(binding));
      const plotBindings = numericBindings.filter((binding) => Boolean(binding.webId));
      const [plotDataResults, stateResults] = await Promise.all([
        getPiTrendsPlotDataForRange(plotBindings, range, options),
        getPiTrendsRecordedHistoryForRange(stateBindings, range, options),
      ]);
      const failedBindings = numericBindings.filter((binding) => (
        !binding.webId || plotDataResults[getTrendBindingCacheKey(binding)]?.status === 'error'
      ));
      const results: Record<string, PiTrendSeriesResult> = { ...plotDataResults, ...stateResults };
      if (failedBindings.length > 0) {
        const cacheAndPublish = (publication: Parameters<NonNullable<Parameters<ProgressiveTrendLoader>[2]>>[0]) => {
          Object.entries(publication.results).forEach(([key, result]) => {
            if (result.status === 'success') {
              trendSeriesCacheRef.current.set(key, { range, series: result.series });
            }
          });
          if (publication.stage === 'preview') {
            publishUpdate?.(publication.results);
          }
        };
        const fallbackResults = range.to - range.from > TREND_PREVIEW_DURATION_MS
          ? await getPiTrendsRecordedHistoryForRange(failedBindings, range, options)
          : (await progressiveTrendLoader(failedBindings, range, cacheAndPublish, options)).results;
        failedBindings.forEach((binding) => {
          const key = getTrendBindingCacheKey(binding);
          const fallback = fallbackResults[key];
          if (fallback) {
            results[key] = fallback;
          } else {
            delete results[key];
          }
        });
      }
      Object.entries(results).forEach(([key, result]) => {
        if (result.status === 'success') {
          trendSeriesCacheRef.current.set(key, { range, series: result.series });
        }
      });
      return results;
    },
    [progressiveTrendLoader],
  );
  const loadTrend = useCallback<LoadTrendSeries>(
    async (bindings, publishUpdate, options) => {
      const range = { from: rangeFrom, to: rangeTo };
      const automaticRefresh = refreshInterval !== '' && timeSelection.endExpression === '*';
      const incrementalBindings = automaticRefresh
        ? bindings.filter((binding) => {
          const cached = trendSeriesCacheRef.current.get(getTrendBindingCacheKey(binding));
          return cached ? canAppendTrendSnapshot(cached.range, range) : false;
        })
        : [];
      const incrementalKeys = new Set(incrementalBindings.map(getTrendBindingCacheKey));
      const fullBindings = bindings.filter((binding) => !incrementalKeys.has(getTrendBindingCacheKey(binding)));
      const results: Record<string, PiTrendSeriesResult> = {};

      const loadFullHistory = async () => {
        if (fullBindings.length === 0) {
          return;
        }
        const fullResults = await loadTrendForRange(fullBindings, range, publishUpdate, options);
        Object.assign(results, fullResults);
      };

      const appendCurrentValues = async () => {
        if (incrementalBindings.length === 0) {
          return;
        }
        const currentValues = await getPiPointsCurrentValues(incrementalBindings);
        incrementalBindings.forEach((binding) => {
          const key = getTrendBindingCacheKey(binding);
          const cached = trendSeriesCacheRef.current.get(key);
          if (!cached) {
            return;
          }
          const current = currentValues[key];
          const series = appendTrendSnapshot(
            cached.series,
            current?.status === 'success' ? current.value : undefined,
            range,
          );
          trendSeriesCacheRef.current.set(key, { range, series });
          results[key] = { status: 'success', series };
        });
      };

      await Promise.all([loadFullHistory(), appendCurrentValues()]);
      return results;
    },
    [loadTrendForRange, rangeFrom, rangeTo, refreshInterval, timeSelection.endExpression],
  );
  const hasPiConnection = piConnection.status === 'connected';

  const programmingQuery = useMemo(() => programmingPiPoints.flatMap((point) => {
    const reference = piPointToQueryReference(point);
    return reference ? [reference] : [];
  }), [programmingPiPoints]);
  const programmingPiContexts = useProgrammingHistory(
    programmingQuery,
    hasPiConnection ? rangeFrom : undefined,
    rangeTo,
    programmingDraft.lastValue !== false,
    refreshCount,
  );
  const handleAddProgrammingToDisplay = useCallback(() => {
    const query = programmingPiPoints.flatMap((point) => {
      const reference = piPointToQueryReference(point);
      return reference ? [reference] : [];
    });
    const element = createProgramming({
      html: programmingDraft.html,
      css: programmingDraft.css,
      javascript: programmingDraft.javascript,
      lastValue: programmingDraft.lastValue,
      transparentBackground: programmingDraft.transparentBackground,
      sip: programmingDraft.sip ? { ...programmingDraft.sip, params: { ...(programmingDraft.sip.params ?? {}) } } : undefined,
      query,
      surface: document.surface,
      existingIds: document.elements.map((item) => item.id),
    });
    cacheProgrammingSipResult(element.id, programmingDraft.sip, programmingSipRuntime.queryKey, programmingSipRuntime.data, timeSelection.range);
    setDocument((current) => appendProgramming(current, element));
    setActiveModule('visualization');
    setIsAssetsPanelOpen(true);
    setProgrammingApplied(programmingDraft);
    setProgrammingSession((current) => ({ mode: 'create', revision: current.revision + 1 }));
    setProgrammingSelection(undefined);
  }, [document.elements, document.surface, programmingDraft, programmingPiPoints, programmingSipRuntime.data, programmingSipRuntime.queryKey, timeSelection.range]);
  const selectedSqlTable = useMemo(() => {
    if (activeModule !== 'sql-query') return null;
    if (selectedElementIds.length === 1) {
      const el = document.elements.find((e) => e.id === selectedElementIds[0]);
      if (el && el.type === SQL_TABLE_TYPE) {
        return el as SqlTableElement;
      }
    }
    return null;
  }, [document, activeModule, selectedElementIds]);

  const [lastExecutedSql, setLastExecutedSql] = useState<{ sql: string; result: OracleQueryResponse } | null>(null);
  const lastExecutedSqlRef = useRef<{ sql: string; result: OracleQueryResponse } | null>(null);
  lastExecutedSqlRef.current = lastExecutedSql;

  const handleSqlResultChange = useCallback((result: OracleQueryResponse, sql: string, config?: Record<string, any>) => {
    const executed = { sql, result };
    lastExecutedSqlRef.current = executed;
    setLastExecutedSql(executed);
    const appliedConfig = config || {};
    setDocument((prev) => {
      const existingIds = prev.elements.map((e) => e.id);
      if (selectedSqlTable) {
        return {
          ...prev,
          elements: prev.elements.map((e) => e.id === selectedSqlTable.id ? { 
            ...e, 
            properties: { 
              ...e.properties, 
              sql, 
              result,
              ...appliedConfig,
            } 
          } : e)
        };
      }
      
      const newTable = createSqlTable({
        sql,
        result,
        surface: prev.surface,
        existingIds,
        ...appliedConfig,
      });
      return {
        ...prev,
        elements: [...prev.elements, newTable],
      };
    });
  }, [selectedSqlTable]);

  const handleSqlApplyToDashboard = useCallback((config: Record<string, any>) => {
    setDocument((prev) => {
      let targetId = selectedSqlTable?.id;
      
      if (!targetId) {
        // Se nenhum estiver selecionado, aplica à última tabela SQL criada
        const sqlTables = prev.elements.filter((e) => e.type === 'sql-table');
        if (sqlTables.length > 0) {
          targetId = sqlTables[sqlTables.length - 1].id;
        }
      }

      if (!targetId) {
        // Se ainda não existir nenhuma tabela, cria uma nova com os dados e as configurações
        const existingIds = prev.elements.map((e) => e.id);
        const currentExecutedSql = lastExecutedSqlRef.current;
        const newTable = createSqlTable({
          sql: currentExecutedSql?.sql || '',
          result: currentExecutedSql?.result || null,
          surface: prev.surface,
          existingIds,
          ...(config as any),
        });
        return {
          ...prev,
          elements: [...prev.elements, newTable],
        };
      }

      return {
        ...prev,
        elements: prev.elements.map((e) => e.id === targetId ? { ...e, properties: { ...e.properties, ...config } } : e)
      };
    });
  }, [selectedSqlTable, lastExecutedSql]);

  const openSaveAsDialog = useCallback(() => {
    setSaveName(document.name);
    setSaveFolderUid(selectedFolderUid);
    setSaveFolderSearch('');
    setSaveValidationError('');
    setSaveState('idle');
    setIsSaveDialogOpen(true);
  }, [document.name, selectedFolderUid]);

  const updateDashboardUrl = useCallback((uid: string) => {
    const savedUrl = new URL(globalThis.location.href);
    savedUrl.searchParams.set('dashboardUid', uid);
    globalThis.history?.replaceState(null, '', `${savedUrl.pathname}${savedUrl.search}`);
  }, []);

  const { startExpression, endExpression } = timeSelection;

  const handleVision3DProjectChange = useCallback((vision3dProject: SceneProjectDocument) => {
    setDocument((current) => {
      if (current.vision3dProject && serializeSceneProject(current.vision3dProject) === serializeSceneProject(vision3dProject)) {return current;}
      return { ...current, vision3dProject };
    });
  }, []);

  const handleVision3DDraftStatusChange = useCallback((status: 'none' | 'local' | 'conflict' | 'recovery' | 'error') => {
    setVision3DDraftStatus(status);
    if (status !== 'conflict' && dashboardLoadConflict?.fields.length === 1 && dashboardLoadConflict.fields[0] === 'vision3dProject') {
      setDashboardLoadConflict(undefined);
      setSaveState(status === 'none' ? 'saved' : 'saved-dirty');
    }
  }, [dashboardLoadConflict]);

  const handleSaveDashboard = useCallback(async () => {
    if (dashboardLoadConflict) {return;}
    if (!dashboardUid) {
      openSaveAsDialog();
      return;
    }

    setSaveState('saving');
    const capturedDocumentFingerprint = serializePersistableDocument(document);
    try {
      const documentToSave = {
        ...getDocumentWithProgrammingDraft(document, editingProgrammingElementId, programmingDraft),
        timeSelection: { startExpression, endExpression },
      };
      const saved = await savePimsVisionDashboard(
        documentToSave,
        dashboardUid,
        selectedFolderUid,
        dashboardVersion,
        (backup) => downloadLegacyDashboardBackup(dashboardUid, backup),
      );
      const changedDuringSave = serializePersistableDocument(documentRef.current) !== capturedDocumentFingerprint;
      setDocument((current) => serializePersistableDocument(current) === capturedDocumentFingerprint ? documentToSave : current);
      setServerProjectBaseline(documentToSave.vision3dProject);
      setDashboardUid(saved.uid);
      setDashboardVersion(saved.version ?? (dashboardVersion === undefined ? undefined : dashboardVersion + 1));
      setDashboardCanEdit(true);
      setDashboardNeeds3dPanelMigration(false);
      cacheDashboardDocument(saved.uid, documentToSave);
      baselineDocumentFingerprintRef.current = serializePersistableDocument(documentToSave);
      setDashboardLoadState('loaded');
      setSaveState(changedDuringSave ? 'saved-dirty' : 'saved');
    } catch (error) {
      setSaveState(error instanceof DashboardWriteConflictError ? 'conflict' : 'error');
    }
  }, [dashboardLoadConflict, dashboardUid, dashboardVersion, document, editingProgrammingElementId, endExpression, openSaveAsDialog, programmingDraft, selectedFolderUid, startExpression]);

  const handleSaveAsDashboard = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = saveName.trim();
    if (!title) {
      setSaveValidationError('Informe um nome para o dashboard.');
      return;
    }

    setSaveState('saving');
    const capturedDocumentFingerprint = serializePersistableDocument(document);
    try {
      if (await hasDashboardTitleConflict(title, saveFolderUid)) {
        setSaveValidationError('Já existe um dashboard com esse nome nesta pasta.');
        setSaveState('idle');
        return;
      }

      const documentWithDraft = {
        ...getDocumentWithProgrammingDraft(document, editingProgrammingElementId, programmingDraft),
        name: title,
        timeSelection: { startExpression, endExpression },
      };
      const documentToSave: DisplayDocument = {
        ...documentWithDraft,
        id: createDisplayDocument({ name: title }).id,
        ...(documentWithDraft.vision3dProject ? { vision3dProject: cloneSceneProjectForSaveAs(documentWithDraft.vision3dProject) } : {}),
      };
      const saved = await savePimsVisionDashboard(documentToSave, undefined, saveFolderUid);
      const latestDocument = documentRef.current;
      const changedDuringSave = serializePersistableDocument(latestDocument) !== capturedDocumentFingerprint;
      let documentAfterSave = documentToSave;
      if (changedDuringSave) {
        const savedProject = documentToSave.vision3dProject;
        const latestProject = latestDocument.vision3dProject;
        documentAfterSave = {
          ...latestDocument,
          id: documentToSave.id,
          name: title,
          ...(savedProject && latestProject ? { vision3dProject: { ...latestProject, projectId: savedProject.projectId } } : {}),
        };
        if (savedProject && documentAfterSave.vision3dProject && serializeSceneProject(savedProject) !== serializeSceneProject(documentAfterSave.vision3dProject)) {
          try {
            const draftKey = getProjectDraftKey(storageContext, saved.uid);
            const pendingEnvelope = serializeProjectDraftEnvelope(documentAfterSave.vision3dProject, saved.version, serializeSceneProject(savedProject));
            if (localStorage.getItem(draftKey)) {
              localStorage.setItem(`${draftKey}:save-as-recovery:${Date.now()}`, pendingEnvelope);
              setVision3DDraftStatus('recovery');
            } else {
              localStorage.setItem(draftKey, pendingEnvelope);
            }
          } catch {setVision3DDraftStatus('error');}
        }
      }
      setDocument((current) => serializePersistableDocument(current) === capturedDocumentFingerprint ? documentToSave : documentAfterSave);
      setServerProjectBaseline(documentToSave.vision3dProject);
      setDashboardUid(saved.uid);
      setDashboardVersion(saved.version);
      setDashboardCanEdit(true);
      setDashboardNeeds3dPanelMigration(false);
      setDashboardLoadConflict(undefined);
      cacheDashboardDocument(saved.uid, documentToSave);
      baselineDocumentFingerprintRef.current = serializePersistableDocument(documentToSave);
      setDashboardLoadState('loaded');
      setSelectedFolderUid(saveFolderUid);
      setIsSaveDialogOpen(false);
      setSaveValidationError('');
      updateDashboardUrl(saved.uid);
      setSaveState(changedDuringSave ? 'saved-dirty' : 'saved');
    } catch (error) {
      setSaveState(error instanceof DashboardWriteConflictError ? 'conflict' : 'error');
    }
  }, [document, editingProgrammingElementId, endExpression, programmingDraft, saveFolderUid, saveName, startExpression, storageContext, updateDashboardUrl]);

  const useLoadedServerDocument = () => {
    if (!dashboardLoadConflict || !window.confirm('Substituir a versão local em memória pela versão recebida do Grafana? Exporte a versão local antes se quiser manter as duas.')) {return;}
    const serverDocument = dashboardLoadConflict.serverDocument;
    setDocument(serverDocument);
    setServerProjectBaseline(serverDocument.vision3dProject);
    setDashboardVersion(dashboardLoadConflict.serverVersion);
    baselineDocumentFingerprintRef.current = serializePersistableDocument(serverDocument);
    cacheDashboardDocument(dashboardLoadConflict.uid, serverDocument);
    setDashboardLoadConflict(undefined); setSaveState('saved');
    setDashboardLoadRevision((revision) => revision + 1);
    setTimeSelection(restoreDashboardTimeSelection(serverDocument.timeSelection));
  };

  if (authenticationState !== 'authenticated') {
    const loginUrl = `/login?redirect=${encodeURIComponent(globalThis.location?.href ?? '')}`;
    return (
      <div className={styles.authGate} data-testid="pims-vision-auth-gate">
        <div className={styles.authCard}>
          <span className={styles.productMark} role="img" aria-label="Aperam Visualization" />
          <h1>{authenticationState === 'checking' ? 'Verificando acesso' : 'Login necessário'}</h1>
          <p>
            {authenticationState === 'checking'
              ? 'Verificando sua sessão no Grafana...'
              : 'Faça login no Grafana para acessar o Visualization.'}
          </p>
          {authenticationState === 'unauthenticated' && (
            <a className={styles.loginButton} href={loginUrl}>Entrar no Grafana</a>
          )}
        </div>
      </div>
    );
  }

  if (dashboardUid && dashboardLoadState !== 'loaded') {
    const message = dashboardLoadState === 'not-found'
      ? 'O dashboard não contém um display PIMS Vision.'
      : dashboardLoadState === 'error'
        ? 'Não foi possível carregar o display.'
        : 'Aguarde enquanto o display é carregado...';
    return (
      <div className={styles.authGate} data-testid="pims-vision-dashboard-loading">
        <div className={styles.authCard}>
          <span className={styles.productMark} role="img" aria-label="Aperam Visualization" />
          <h1>{dashboardLoadState === 'loading' ? 'Carregando display' : 'Display indisponível'}</h1>
          <p>{message}</p>
        </div>
      </div>
    );
  }

  const renderProgrammingQuery = (expanded: boolean) => {
    const searchId = expanded ? 'programming-pi-system-search-expanded' : 'programming-pi-system-search';
    return (
      <div className={expanded ? styles.programmingExpandedQuery : styles.programmingPiSearch}>
        <div className={styles.assetsSectionHeader}>
          <button
            type="button"
            className={styles.sectionCollapseButton}
            aria-expanded={isProgrammingPiSearchOpen}
            aria-controls={searchId}
            data-testid={expanded ? undefined : "programming-pi-system-toggle"}
            onClick={() => setIsProgrammingPiSearchOpen((open) => !open)}
          >
            <span className={styles.assetsSectionLabel}>PI System</span>
            <ChevronIcon expanded={isProgrammingPiSearchOpen} />
          </button>
          <button
            type="button"
            className={isProgrammingPiFiltersOpen ? styles.piFilterButtonActive : styles.piFilterButton}
            data-testid={expanded ? undefined : "programming-pi-point-filter-toggle"}
            aria-label="Filtros da pesquisa de PI Points"
            aria-expanded={isProgrammingPiFiltersOpen}
            title="Filtros"
            onClick={() => setIsProgrammingPiFiltersOpen((open) => !open)}
          >
            <FilterIcon />
          </button>
        </div>
        {isProgrammingPiSearchOpen && (
          <div id={searchId} className={styles.piSearchContent}>
            <PiPointSearch
              enabled={hasPiConnection}
              inputId={expanded ? 'programming-expanded-pi-point-input' : undefined}
              filtersOpen={isProgrammingPiFiltersOpen && expanded === programmingQueryExpanded}
              onCloseFilters={() => setIsProgrammingPiFiltersOpen(false)}
              onSelect={(point) => {
                const next = programmingPiPoints.some((candidate) => getProgrammingPiPointKey(candidate) === getProgrammingPiPointKey(point))
                  ? programmingPiPoints
                  : [...programmingPiPoints, point];
                updateProgrammingQuery(next);
              }}
            />
          </div>
        )}
        <div className={styles.programmingQuery} data-testid={expanded ? "programming-pi-query-expanded" : "programming-pi-query"}>
          <div className={styles.programmingQueryHeader}>
            <span className={styles.programmingQueryTitle}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                <path d="m8 2 6 3-6 3-6-3 6-3Zm-6 6 6 3 6-3M2 11l6 3 6-3" />
              </svg>
              Query ({programmingPiPoints.length})
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={programmingDraft.lastValue !== false}
              className={styles.programmingLastValue}
              onClick={() => commitProgrammingDraft({ ...programmingDraft, lastValue: programmingDraft.lastValue === false })}
            >
              Last Value
              <span className={styles.programmingSwitchTrack} aria-hidden="true" />
            </button>
            {!expanded && (
              <ProgrammingExpandButton
                label="Expandir Query"
                onClick={() => {
                  setIsProgrammingPiFiltersOpen(false);
                  setProgrammingQueryExpanded(true);
                }}
              />
            )}
          </div>
          <details className={styles.programmingTagImport}>
            <summary>Colar lista de tags</summary>
            <textarea
              aria-label="Lista de tags, uma por linha"
              placeholder="Uma tag por linha"
              rows={3}
              value={programmingTagList}
              disabled={programmingTagImportRunning}
              onChange={(event) => {
                setProgrammingTagList(event.target.value);
                setProgrammingTagImportMessage('');
              }}
            />
            <button
              type="button"
              disabled={!hasPiConnection || !programmingTagList.trim() || programmingTagImportRunning}
              className={styles.programmingImportButton}
              onClick={importProgrammingTags}
            >
              {programmingTagImportRunning ? 'Buscando tags…' : 'Adicionar tags'}
            </button>
            <div role="status" className={styles.programmingImportStatus}>{programmingTagImportMessage}</div>
          </details>
          {programmingPiPoints.length === 0 ? (
            <span className={styles.programmingQueryEmpty}>Selecione tags na pesquisa para adicioná-las à consulta.</span>
          ) : (
            <>
              <div className={styles.programmingQueryActions}>
                <label>
                  <input
                    type="checkbox"
                    checked={selectedProgrammingCount === programmingPiPoints.length}
                    onChange={(event) => setSelectedProgrammingTags(event.target.checked ? programmingPiPoints.map(getProgrammingPiPointKey) : [])}
                  />
                  Selecionar todas
                </label>
                <button type="button" disabled={selectedProgrammingCount === 0} onClick={() => removeProgrammingTags(selectedProgrammingTags)}>
                  Remover selecionadas ({selectedProgrammingCount})
                </button>
              </div>
              <ul className={styles.programmingQueryList}>
                {programmingPiPoints.map((point) => {
                  const key = getProgrammingPiPointKey(point);
                  return (
                    <li key={key}>
                      <label>
                        <input
                          type="checkbox"
                          aria-label={`Selecionar ${point.name}`}
                          checked={selectedProgrammingTags.has(key)}
                          onChange={(event) => {
                            if (event.target.checked) {
                              selectedProgrammingTags.add(key);
                            } else {
                              selectedProgrammingTags.delete(key);
                            }
                            setSelectedProgrammingTags([...selectedProgrammingTags]);
                          }}
                        />
                        <span title={point.name}>{point.name}</span>
                      </label>
                      <button type="button" title={`Remover ${point.name}`} aria-label={`Remover ${point.name} da consulta`} onClick={() => removeProgrammingTags(new Set([key]))}>×</button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
        {programmingPiPoints.length > 0 && (
          <p className={styles.programmingPiHint}>
            Use window.pimsVision.piPoints ou window.pimsVision.piPointsByName no JavaScript.
          </p>
        )}
      </div>
    );
  };

  return (
    <div
      data-testid="pims-vision-home"
      data-visualization-theme={visualizationTheme}
      className={`${styles.container} ${visualizationTheme === 'light' ? styles.themeLight : styles.themeDark}`}
    >
      {! (kioskMode && editorMode === 'view') && <header className={presentationMode ? styles.headerPresentation : styles.header} data-testid="pims-vision-header">
        <span
          className={presentationMode ? styles.productMarkPresentation : styles.productMark}
          role="img"
          aria-label="Aperam Visualization"
        />
        <div className={styles.productName}>Visualization</div>
        <div className={styles.displayContext}>Display operacional</div>
        <div className={styles.headerActions}>
          <div className={styles.headerConnectionRow}>
            <button
              type="button"
              className={presentationMode ? styles.presentationButtonActive : styles.presentationButton}
              onClick={() => setPresentationMode((prev) => !prev)}
              title={presentationMode ? 'Sair do modo apresentação (Esc)' : 'Modo apresentação'}
              aria-label="Modo apresentação"
              aria-pressed={presentationMode}
              data-testid="pims-vision-presentation-toggle"
            >
              <PresentationIcon />
              <span>Apresentação</span>
            </button>
            <div className={styles.themeSelector} role="group" aria-label="Tema visual">
              <button type="button" className={visualizationTheme === 'dark' ? styles.themeButtonActive : styles.themeButton} aria-pressed={visualizationTheme === 'dark'} data-testid="visualization-theme-dark" onClick={() => setVisualizationTheme('dark')}>Escuro</button>
              <button type="button" className={visualizationTheme === 'light' ? styles.themeButtonActive : styles.themeButton} aria-pressed={visualizationTheme === 'light'} data-testid="visualization-theme-light" onClick={() => setVisualizationTheme('light')}>Claro</button>
            </div>
            <div className={`${styles.connectionStatus} ${piConnection.status === 'connected' ? styles.connectionStatusConnected : ''}`} data-testid="pi-connection-status">
              {getConnectionLabel(piConnection)}
            </div>
          </div>
          <div className={styles.headerSaveRow} style={{ display: presentationMode ? 'none' : 'flex' }}>
            <div id="pims-vision-header-portal" />
            <div className={styles.headerAutoRefresh}>
              <button
                type="button"
                className={styles.headerRefreshButton}
                data-testid="header-refresh-now"
                title="Atualizar agora"
                aria-label="Atualizar agora"
                onClick={handleManualRefresh}
              >
                <RefreshIcon />
              </button>
              <span className={styles.headerRefreshLabel}>Atualização automática:</span>
              <select
                className={styles.headerRefreshSelect}
                value={refreshInterval}
                data-testid="header-auto-refresh-select"
                aria-label="Intervalo de atualização automática"
                onChange={(e) => setRefreshInterval(e.target.value)}
              >
                {REFRESH_INTERVAL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {dashboardNeeds3dPanelMigration && dashboardCanEdit && <button
              type="button"
              className={styles.saveAsButton}
              data-testid="pims-vision-migrate-legacy-3d-dashboard"
              disabled={dashboardMigrationState === 'running' || saveState === 'saving'}
              onClick={() => void handleMigrateLegacy3DDashboard()}
              title="Baixa o JSON original e substitui somente o painel Text legado pelo painel operacional 3D."
            >{dashboardMigrationState === 'running' ? 'Atualizando painel 3D…' : 'Atualizar painel 3D legado'}</button>}
            <button
              type="button"
              className={styles.saveButton}
              data-testid="pims-vision-save-dashboard"
              disabled={!dashboardCanEdit || saveState === 'saving' || Boolean(dashboardLoadConflict)}
              onClick={handleSaveDashboard}
            >{saveState === 'saving' ? 'Salvando...' : hasUnsavedChanges ? 'Salvar*' : 'Salvar'}</button>
            <button
              type="button"
              className={styles.saveAsButton}
              data-testid="pims-vision-save-as-dashboard"
              disabled={!dashboardCanEdit || saveState === 'saving'}
              onClick={openSaveAsDialog}
            >Salvar como</button>
            <button type="button" className={styles.saveAsButton} disabled={!dashboardCanEdit || !dashboardUid || sharingDisplay || saveState === 'saving' || Boolean(document.vision3dProject)} title={document.vision3dProject ? 'Compartilhamento público de projetos 3D será disponibilizado na Fase 8.' : undefined} onClick={handleShareDisplay}>
              {sharingDisplay ? 'Gerando link…' : document.vision3dProject ? 'Compartilhamento 3D indisponível' : 'Compartilhar'}
            </button>
            {saveState !== 'idle' && (
              <span className={saveState === 'error' ? styles.saveError : styles.saveStatus} role="status">
                {dashboardLoadConflict ? `Conflito ao recarregar ${dashboardLoadConflict.uid}: edições locais e do servidor divergem em ${dashboardLoadConflict.fields.join(', ')}. Exporte as versões ou salve a local como novo dashboard.` : saveState === 'saved' ? 'Salvo no Grafana' : saveState === 'saved-dirty' ? 'Versão salva; há novas alterações pendentes.' : saveState === 'error' ? 'Não foi possível salvar' : saveState === 'conflict' ? 'Conflito de versão. Recarregue antes de salvar.' : ''}
              </span>
            )}
            {dashboardMigrationMessage && <span role="status" className={dashboardMigrationState === 'error' || dashboardMigrationState === 'conflict' ? styles.saveError : styles.saveStatus}>{dashboardMigrationMessage}</span>}
            {dashboardLoadConflict && <div role="group" aria-label="Resolver conflito de carregamento do dashboard" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button type="button" className={styles.saveAsButton} onClick={() => downloadDashboardDocument(dashboardLoadConflict.localDocument, 'local')}>Exportar versão local</button>
              <button type="button" className={styles.saveAsButton} onClick={() => downloadDashboardDocument(dashboardLoadConflict.serverDocument, 'servidor')}>Exportar versão do servidor</button>
              <button type="button" className={styles.saveAsButton} onClick={useLoadedServerDocument}>Usar versão do servidor</button>
            </div>}
            {activeModule === 'vision3d' && vision3DDraftStatus !== 'none' && <span role="status" className={vision3DDraftStatus === 'error' || vision3DDraftStatus === 'conflict' ? styles.saveError : styles.saveStatus}>{vision3DDraftStatus === 'local' ? 'Rascunho local · não salvo no servidor' : vision3DDraftStatus === 'conflict' ? 'Conflito de versão do rascunho · revisar em Arquivo' : vision3DDraftStatus === 'recovery' ? 'Rascunho antigo disponível para recuperação em Arquivo' : 'Erro no salvamento local · exporte o projeto'}</span>}
          </div>
        </div>
      </header>}
      {isSaveDialogOpen && (
        <div className={styles.dialogBackdrop} role="presentation">
          <form className={styles.saveDialog} role="dialog" aria-modal="true" aria-labelledby="save-dashboard-title" onSubmit={handleSaveAsDashboard}>
            <h2 id="save-dashboard-title">Salvar como</h2>
            <label className={styles.dialogLabel} htmlFor="save-dashboard-name">Nome do dashboard</label>
            <input
              id="save-dashboard-name"
              className={styles.dialogInput}
              value={saveName}
              autoFocus
              onChange={(event) => {
                setSaveName(event.target.value);
                setSaveValidationError('');
              }}
            />
            <label className={styles.dialogLabel} htmlFor="save-dashboard-folder-search">Pasta</label>
            <input
              id="save-dashboard-folder-search"
              className={styles.dialogInput}
              value={saveFolderSearch}
              placeholder="Buscar pastas"
              onChange={(event) => {
                setSaveFolderSearch(event.target.value);
              }}
            />
            <FolderPicker
              folders={folders}
              search={saveFolderSearch}
              selectedFolderUid={saveFolderUid}
              expandedFolderUids={expandedFolderUids}
              classes={{
                tree: styles.folderTree,
                row: styles.folderRow,
                rowSelected: styles.folderRowSelected,
                toggle: styles.folderToggle,
                indent: styles.folderIndent,
                empty: styles.folderEmpty,
              }}
              onSelect={(folderUid) => {
                setSaveFolderUid(folderUid);
                setSaveValidationError('');
              }}
              onToggle={(folderUid) => setExpandedFolderUids((current) => (
                current.includes(folderUid)
                  ? current.filter((uid) => uid !== folderUid)
                  : [...current, folderUid]
              ))}
            />
            {saveValidationError && <span className={styles.dialogError} role="alert">{saveValidationError}</span>}
            <div className={styles.dialogActions}>
              <button
                type="button"
                className={styles.dialogCancelButton}
                onClick={() => setIsSaveDialogOpen(false)}
              >Cancelar</button>
              <button type="submit" className={styles.dialogSaveButton} data-testid="pims-vision-save-as-submit" disabled={saveState === 'saving'}>
                {saveState === 'saving' ? 'Salvando...' : 'Salvar como'}
              </button>
            </div>
          </form>
        </div>
      )}
      <div className={presentationMode ? styles.workspacePresentation : styles.workspace}>
        <aside className={styles.globalModuleRail} aria-label="Módulos Aperam Visualization" style={{ display: presentationMode || (kioskMode && editorMode === 'view') ? 'none' : undefined }}>
          <div className={styles.assetsRail} aria-label="Navegação de ativos">
            <button
              type="button"
              className={
                activeModule === 'visualization' && isAssetsPanelOpen
                  ? styles.assetsRailActive
                  : styles.assetsRailButton
              }
              title={isAssetsPanelOpen ? 'Ocultar barra de ferramentas' : 'Visualização'}
              aria-label={isAssetsPanelOpen ? 'Ocultar barra de ferramentas' : 'Mostrar barra de ferramentas'}
              aria-pressed={isAssetsPanelOpen}
              data-testid="pims-vision-toggle-assets-panel"
              onClick={() => handleModuleToggle('visualization')}
            ><CubeIcon /></button>
            <button
              type="button"
              className={activeModule === 'sheets' ? styles.assetsRailActive : styles.assetsRailButton}
              title="Mini-Sheets"
              aria-label="Mini-Sheets"
              aria-pressed={activeModule === 'sheets'}
              data-testid="pims-vision-sheets-tab"
              onClick={() => handleModuleToggle('sheets')}
            ><SheetsIcon /></button>
            <button
              type="button"
              className={activeModule === 'sql-query' ? styles.assetsRailActive : styles.assetsRailButton}
              title="Consulta SQL Oracle"
              aria-label="Consulta SQL Oracle"
              aria-pressed={activeModule === 'sql-query'}
              data-testid="pims-vision-sql-query-tab"
              onClick={() => handleModuleToggle('sql-query')}
            ><DatabaseIcon /></button>
            <button
              type="button"
              className={activeModule === 'programming' ? styles.assetsRailActive : styles.assetsRailButton}
              title="Programming"
              aria-label="Programming"
              aria-pressed={activeModule === 'programming'}
              data-testid="pims-vision-programming-tab"
              onClick={handleProgrammingModuleToggle}
            ><ProgrammingIcon /></button>
            <button
              type="button"
              className={activeModule === 'vision3d' ? styles.assetsRailActive : styles.assetsRailButton}
              title="Visão 3D"
              aria-label="Visão 3D"
              aria-pressed={activeModule === 'vision3d'}
              data-testid="pims-vision-3d-tab"
              onClick={() => handleModuleToggle('vision3d')}
            ><span aria-hidden="true" style={{ fontSize: 11, fontWeight: 700 }}>3D</span></button>
            <button
              type="button"
              className={piChatOpen ? styles.assetsRailActive : styles.assetsRailButton}
              title="PiChat"
              aria-label="PiChat"
              aria-pressed={piChatOpen}
              data-testid="pims-vision-pichat-tab"
              onClick={() => setPiChatOpen((prev) => !prev)}
            ><PiChatIcon /></button>
          </div>
        </aside>
        <aside
          className={isAssetsPanelOpen ? styles.assetsPanel : styles.assetsPanelCollapsed}
          style={{ display: (activeModule === 'vision3d' || presentationMode || (kioskMode && editorMode === 'view')) ? 'none' : undefined }}
          data-testid="pims-vision-assets-panel"
          aria-label="Painel do módulo ativo"
        >
            <div className={styles.assetsBody} data-testid="pims-vision-assets-body" style={{ display: isAssetsPanelOpen ? 'flex' : 'none' }}>
              <div style={{ display: activeModule === 'visualization' ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column', height: '100%' }}>
                  <div className={styles.assetsHeader} role="tablist" aria-label="Módulos do painel">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={assetsTab === 'assets'}
                      className={assetsTab === 'assets' ? styles.assetsHeaderTabActive : styles.assetsHeaderTab}
                      data-testid="pims-vision-assets-tab"
                      onClick={() => setAssetsTab('assets')}
                    ><span className={styles.assetsIcon} aria-hidden="true"><CubeIcon /></span><span>Data</span></button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={assetsTab === 'library'}
                      className={assetsTab === 'library' ? styles.assetsHeaderTabActive : styles.assetsHeaderTab}
                      data-testid="pims-vision-library-tab"
                      onClick={() => setAssetsTab('library')}
                    ><span className={styles.assetsIcon} aria-hidden="true"><FactoryIcon /></span><span>Library</span></button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={assetsTab === 'calculations'}
                      className={assetsTab === 'calculations' ? styles.assetsHeaderTabActive : styles.assetsHeaderTab}
                      data-testid="pims-vision-calculations-tab"
                      onClick={() => setAssetsTab('calculations')}
                    ><span className={styles.assetsIcon} aria-hidden="true"><CalculatorIcon /></span><span>Calculation</span></button>
                  </div>
                  <div className={styles.assetsContent}>
                    <div className={styles.assetsPiSearch} hidden={assetsTab !== 'assets'}>
                      <div className={styles.assetsSectionHeader}>
                        <button
                          type="button"
                          className={styles.sectionCollapseButton}
                          aria-expanded={isPiSearchOpen}
                          aria-controls="pi-system-search-content"
                          data-testid="pi-system-toggle"
                          onClick={() => setIsPiSearchOpen((open) => !open)}
                        >
                          <span className={styles.assetsSectionLabel}>PI System</span>
                          <ChevronIcon expanded={isPiSearchOpen} />
                        </button>
                        <button
                          type="button"
                          className={isPiPointFiltersOpen ? styles.piFilterButtonActive : styles.piFilterButton}
                          data-testid="pi-point-filter-toggle"
                          aria-label="Filtros da pesquisa de PI Points"
                          aria-expanded={isPiPointFiltersOpen}
                          title="Filtros"
                          onClick={() => setIsPiPointFiltersOpen((open) => !open)}
                        >
                          <FilterIcon />
                        </button>
                      </div>
                      {isPiSearchOpen && <div id="pi-system-search-content" className={styles.piSearchContent}>
                        {editorMode === 'edit' ? (
                          <PiPointSearch
                            enabled={piConnection.status === 'connected'}
                            onSelect={setSelectedPiPoint}
                            filtersOpen={isPiPointFiltersOpen}
                            onCloseFilters={() => setIsPiPointFiltersOpen(false)}
                          />
                        ) : (
                          <p className={styles.viewHint}>Selecione Editar para pesquisar e vincular PI Points.</p>
                        )}
                      </div>}
                    </div>
                    {loadedAssetsTabsRef.current.has('library') && <div className={styles.libraryTabContent} hidden={assetsTab !== 'library'}>
                      <LibraryPanel />
                    </div>}
                    {loadedAssetsTabsRef.current.has('calculations') && <div className={`${styles.libraryTabContent} ${styles.calculationsTabContent}`} hidden={assetsTab !== 'calculations'}>
                      <CalculationsPanel
                        document={document}
                        onChange={setDocument}
                        resolvePiPoint={resolveCalculationPiPoint}
                        // O snapshot não precisa esperar o health check do
                        // datasource; ambos podem ocorrer em paralelo.
                        loadValue={getPiPointCurrentValue}
                        openCalculationId={openCalculationId}
                        onCalculationOpenHandled={() => setOpenCalculationId(undefined)}
                      />
                    </div>}
                  </div>
              </div>
              <div style={{ display: activeModule === 'sheets' ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column', height: '100%' }}>
                <div id="pims-sheets-menu-slot" className={styles.sheetsMenuSlot} data-testid="pims-sheets-menu-slot" />
              </div>
              <div style={{ display: activeModule === 'sql-query' ? 'flex' : 'none', flexDirection: 'column', height: '100%' }}>
                {loadedModulesRef.current.has('sql-query') && <Suspense fallback={<p>Carregando SQL...</p>}>
                  <SqlQueryPanel
                    onResultChange={handleSqlResultChange}
                    onApplyToDashboard={handleSqlApplyToDashboard}
                    sqlToLoad={selectedSqlTable?.properties.sql}
                  />
                </Suspense>}
              </div>
              <div style={{ display: activeModule === 'programming' ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column', height: '100%' }}>
                {loadedModulesRef.current.has('programming') && <Suspense fallback={<p>Carregando Programming...</p>}><ProgrammingPanel
                  variant="editor"
                  document={programmingDraft}
                  onDocumentChange={commitProgrammingDraft}
                  onApply={handleProgrammingApply}
                  onAddToDisplay={handleAddProgrammingToDisplay}
                  onNewProgramming={startNewProgramming}
                  sessionKey={programmingSession.revision}
                  visualizationTheme={visualizationTheme}
                  sipRuntime={programmingSipRuntime}
                  beforeEditor={activeModule === 'programming' ? (
                    <>
                      <div hidden={programmingQueryExpanded}>{renderProgrammingQuery(false)}</div>
                      {programmingQueryExpanded && (
                        <ProgrammingDialog
                          title="Query"
                          className={visualizationTheme === 'light' ? styles.themeLight : styles.themeDark}
                          onDismiss={() => {
                            setIsProgrammingPiFiltersOpen(false);
                            setProgrammingQueryExpanded(false);
                          }}
                        >
                          {renderProgrammingQuery(true)}
                        </ProgrammingDialog>
                      )}
                    </>
                  ) : null}
                /></Suspense>}
              </div>
            </div>
        </aside>
        <main className={styles.editorArea} data-testid="pims-vision-editor-area">
          <div style={{ display: activeModule === 'vision3d' ? 'flex' : 'none', flex: 1, minWidth: 0, minHeight: 0 }} data-testid="pims-vision-3d-workspace">
            {loadedModulesRef.current.has('vision3d') && <Suspense fallback={<p>Carregando Visão 3D...</p>}>{dashboardUid && !dashboardCanEdit && serverProjectBaseline
              ? <OperationalSceneViewer project={serverProjectBaseline} dashboardUid={dashboardUid} dark={visualizationTheme === 'dark'} historicalAt={timeSelection.range.to} historicalFrom={timeSelection.range.from} kiosk={isGrafanaKioskMode()} />
              : <Vision3DEditor active={activeModule === 'vision3d'} theme={visualizationTheme} initialProject={serverProjectBaseline} onProjectChange={handleVision3DProjectChange} onDraftStatusChange={handleVision3DDraftStatusChange} storageContextKey={storageContext} dashboardUid={dashboardUid} serverVersion={dashboardVersion} projectLoadContextKey={`${storageContext}:${dashboardLoadRevision}`} saving={saveState === 'saving'} />}</Suspense>}
          </div>
          <div style={{ display: activeModule === 'visualization' || activeModule === 'sql-query' ? 'flex' : 'none', flex: 1, minWidth: 0, minHeight: 0 }}>
            <div className={styles.sqlDashboardWorkspace}>
              <DisplayEditor
              document={document}
              onChange={setDocument}
              onSelectionChange={setSelectedElementIds}
              onModeChange={setEditorMode}
              selectedPiPoint={selectedPiPoint}
              // Não bloquear o primeiro snapshot pelo teste de conexão. O
              // loader trata falhas do datasource e o status continua visível
              // separadamente no cabeçalho.
              loadValue={getPiPointCurrentValue}
              loadPiPointDatabaseLimits={hasPiConnection ? getPiPointDatabaseLimits : undefined}
              loadDigitalStates={hasPiConnection ? getPiPointDigitalStates : undefined}
              loadValues={getPiPointsCurrentValues}
              // Não bloquear a primeira prévia pela checagem de conexão. O
              // loader consulta o datasource e mantém a tendência carregando
              // até haver resposta, em vez de exibir BAD durante o handshake.
              loadTrend={loadTrend}
              loadRecordedTrend={loadTrend}
              loadTrendForRange={loadTrendForRange}
              loadRecordedData={(bindings, range, options) => getPiTrendsRecordedHistoryForRange(bindings, range, options)}
              loadInterpolatedData={(bindings, range, options) => getPiTrendsPreviewForRange(bindings, range, options)}
              showToolbar={isAssetsPanelOpen}
              symbolModeOnly={assetsTab === 'calculations'}
              dropSymbolType={dropSymbolType}
              onDropSymbolTypeChange={setDropSymbolType}
              trendRefreshKey={`${rangeFrom}:${rangeTo}:${refreshCount}`}
              trendTimeRange={{ from: rangeFrom, to: rangeTo }}
              timeSelection={timeSelection}
              onTimeSelectionChange={setTimeSelection}
              onCalculationOpen={(calculationId) => {
                setAssetsTab('calculations');
                setIsAssetsPanelOpen(true);
                setOpenCalculationId(calculationId);
              }}
              onProgrammingEdit={handleProgrammingEdit}
              presentationMode={presentationMode}
              readOnly={!dashboardCanEdit}
              />
            </div>
          </div>
          <div style={{ display: activeModule === 'sheets' ? 'flex' : 'none', flex: 1, minWidth: 0, minHeight: 0 }}>
            {loadedModulesRef.current.has('sheets') && <Suspense fallback={<p>Carregando Sheets...</p>}><MiniSheetsPanel
              initialDocument={document.miniSheets}
              dataLinkMenuHostId="pims-sheets-menu-slot"
              dataLinkMenuActive={activeModule === 'sheets' && isAssetsPanelOpen}
              refreshKey={`${rangeFrom}:${rangeTo}:${refreshCount}`}
              onChange={(miniSheetsDoc) => {
                setDocument((prev) => {
                  if (prev.miniSheets === miniSheetsDoc) {
                    return prev;
                  }
                  return {
                    ...prev,
                    miniSheets: miniSheetsDoc,
                  };
                });
              }}
            /></Suspense>}
          </div>
          <div
            style={{
              display: activeModule === 'programming' ? 'flex' : 'none',
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              flexDirection: 'column',
            }}
            data-testid="pims-vision-programming-workspace"
          >
            {loadedModulesRef.current.has('programming') && <Suspense fallback={<p>Carregando Programming...</p>}><ProgrammingPanel
              variant="preview"
              appliedDocument={editingProgrammingElementId ? programmingDraft : programmingApplied}
              piPoints={programmingPiContexts.points}
              sipData={(editingProgrammingElementId ? programmingDraft : programmingApplied).sip?.enabled ? programmingSipRuntime.data : undefined}
              sipRuntime={programmingSipRuntime}
              historyStatus={programmingPiContexts.status}
            /></Suspense>}
          </div>
        </main>
      </div>
      <div style={{ display: activeModule === 'vision3d' ? 'none' : undefined }} aria-hidden={activeModule === 'vision3d'}>
        <TimeRangeBar
          selection={timeSelection}
          onChange={setTimeSelection}
          presentationMode={presentationMode}
        />
      </div>
      <PiChatPopover open={piChatOpen} onClose={() => setPiChatOpen(false)} />
    </div>
  );
}

interface FolderPickerProps {
  folders: GrafanaDashboardFolder[];
  search: string;
  selectedFolderUid: string;
  expandedFolderUids: string[];
  classes: {
    tree: string;
    row: string;
    rowSelected: string;
    toggle: string;
    indent: string;
    empty: string;
  };
  onSelect: (folderUid: string) => void;
  onToggle: (folderUid: string) => void;
}

function FolderPicker({
  folders,
  search,
  selectedFolderUid,
  expandedFolderUids,
  classes,
  onSelect,
  onToggle,
}: FolderPickerProps) {
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const foldersByParent = new Map<string, GrafanaDashboardFolder[]>();
  folders.forEach((folder) => {
    const parentUid = folder.parentFolderUid ?? '';
    const siblings = foldersByParent.get(parentUid) ?? [];
    siblings.push(folder);
    foldersByParent.set(parentUid, siblings);
  });
  foldersByParent.forEach((siblings) => siblings.sort((first, second) => first.title.localeCompare(second.title)));

  if (normalizedSearch) {
    const matches = folders.filter((folder) => folder.title.toLocaleLowerCase().includes(normalizedSearch));
    return (
      <div className={classes.tree} role="tree" aria-label="Pastas disponíveis">
        {matches.length === 0 ? (
          <span className={classes.empty}>Nenhuma pasta encontrada.</span>
        ) : matches.map((folder) => (
          <button
            key={folder.uid}
            type="button"
            className={selectedFolderUid === folder.uid ? classes.rowSelected : classes.row}
            role="treeitem"
            aria-selected={selectedFolderUid === folder.uid}
            onClick={() => onSelect(folder.uid)}
          >{folder.title}</button>
        ))}
      </div>
    );
  }

  const renderChildren = (parentUid: string, depth: number): React.ReactNode => (
    (foldersByParent.get(parentUid) ?? []).map((folder) => {
      const children = foldersByParent.get(folder.uid) ?? [];
      const isExpanded = expandedFolderUids.includes(folder.uid);
      return (
        <React.Fragment key={folder.uid}>
          <div className={selectedFolderUid === folder.uid ? classes.rowSelected : classes.row} role="treeitem" aria-level={depth + 1} aria-selected={selectedFolderUid === folder.uid}>
            <span className={classes.indent} style={{ width: `${depth * 16}px` }} />
            {children.length > 0 ? (
              <button type="button" className={classes.toggle} aria-label={`${isExpanded ? 'Fechar' : 'Abrir'} ${folder.title}`} aria-expanded={isExpanded} onClick={() => onToggle(folder.uid)}>{isExpanded ? '⌄' : '›'}</button>
            ) : <span className={classes.toggle} aria-hidden="true" />}
            <button type="button" className={classes.row} onClick={() => onSelect(folder.uid)}>{folder.title}</button>
          </div>
          {isExpanded && renderChildren(folder.uid, depth + 1)}
        </React.Fragment>
      );
    })
  );

  return (
    <div className={classes.tree} role="tree" aria-label="Pastas disponíveis">
      <button type="button" className={selectedFolderUid === '' ? classes.rowSelected : classes.row} role="treeitem" aria-selected={selectedFolderUid === ''} onClick={() => onSelect('')}>Geral</button>
      {renderChildren('', 0)}
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  themeDark: visualizationThemeDark,
  themeLight: visualizationThemeLight,
  authGate: css`
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
    padding: 24px;
    box-sizing: border-box;
    color: #f1f2f5;
    background: #080f19;
  `,
  authCard: css`
    display: flex;
    flex-direction: column;
    align-items: center;
    width: min(420px, 100%);
    padding: 32px;
    box-sizing: border-box;
    border: 1px solid #2b394a;
    border-radius: 12px;
    background: #111923;
    text-align: center;

    h1 { margin: 8px 0; font-size: 22px; }
    p { margin: 0 0 20px; color: #aeb3bf; line-height: 1.5; }
  `,
  loginButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 36px;
    padding: 0 16px;
    border-radius: 8px;
    color: #ffffff;
    background: #d33b91;
    text-decoration: none;
    font-weight: 600;
  `,
  container: css`
    display: flex;
    flex-direction: column;
    height: calc(100vh - 40px);
    height: calc(100dvh - 40px);
    max-height: calc(100vh - 40px);
    max-height: calc(100dvh - 40px);
    width: 100%;
    min-height: 0;
    box-sizing: border-box;
    overflow: hidden;
    color: var(--text-primary);
    background:
      radial-gradient(circle at 55% 35%, var(--canvas-glow), transparent 48%),
      var(--app-bg);

    input::placeholder,
    textarea::placeholder {
      color: var(--text-muted);
      opacity: 1;
    }

    select option {
      color: var(--text-primary);
      background: var(--input-bg);
    }
    border: 1px solid var(--border-color);
    border-radius: 8px;
  `,
  header: css`
    flex: 0 0 76px;
    min-height: 76px;
    padding: 0 ${theme.spacing(3.5)};
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    box-sizing: border-box;
    color: var(--text-primary);
    background: var(--top-header-bg);
    border-bottom: 1px solid var(--border-color);
  `,
  headerPresentation: css`
    flex: 0 0 46px;
    min-height: 46px;
    padding: 0 ${theme.spacing(2)};
    display: flex;
    align-items: center;
    gap: ${theme.spacing(1)};
    box-sizing: border-box;
    color: var(--text-primary);
    background: var(--top-header-bg);
    border-bottom: 1px solid var(--border-color);
    transition: all 0.2s ease;
  `,
  productMark: css`
    width: 158px;
    height: 68px;
    flex: 0 0 158px;
    background-image: var(--brand-logo);
    background-repeat: no-repeat;
    background-position: center;
    background-size: contain;
  `,
  productMarkPresentation: css`
    width: 110px;
    height: 38px;
    flex: 0 0 110px;
    background-image: var(--brand-logo);
    background-repeat: no-repeat;
    background-position: center;
    background-size: contain;
    transition: all 0.2s ease;
  `,
  productName: css`
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  `,
  displayContext: css`display: none;`,
  headerActions: css`
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 3px;
    box-sizing: border-box;
    margin-left: auto;
  `,
  headerConnectionRow: css`
    display: flex;
    align-items: center;
    gap: 8px;
  `,
  headerSaveRow: css`
    display: flex;
    align-items: center;
    gap: 6px;
  `,
  headerAutoRefresh: css`
    display: flex;
    align-items: center;
    gap: 6px;
    margin-right: 6px;
  `,
  headerRefreshButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    background: var(--button-bg);
    color: var(--text-primary);
    cursor: pointer;

    &:hover {
      color: var(--accent);
      background: var(--button-hover);
      border-color: var(--accent);
    }
  `,
  headerRefreshLabel: css`
    font-size: 11px;
    font-weight: 500;
    color: var(--text-secondary);
    white-space: nowrap;
  `,
  headerRefreshSelect: css`
    min-width: 95px;
    height: 30px;
    padding: 2px 8px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    outline: none;
    color: var(--text-primary);
    background: var(--input-bg);
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;

    &:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--focus-ring);
    }
  `,
  saveButton: css`
    height: 30px;
    padding: 0 12px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    color: var(--accent-contrast);
    background: var(--accent);
    cursor: pointer;
    font-size: 11px;
    font-weight: 600;
    &:hover:not(:disabled) { background: var(--accent-hover); }
    &:disabled { opacity: 0.65; cursor: wait; }
  `,
  saveAsButton: css`
    height: 30px;
    padding: 0 12px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    color: var(--text-primary);
    background: var(--button-bg);
    cursor: pointer;
    font-size: 11px;
    font-weight: 600;
    &:hover:not(:disabled) { background: var(--button-hover); }
    &:disabled { opacity: 0.65; cursor: wait; }
  `,
  saveStatus: css`
    color: var(--success);
    font-size: 12px;
    white-space: nowrap;
  `,
  saveError: css`
    color: var(--danger);
    font-size: 12px;
    white-space: nowrap;
  `,
  dialogBackdrop: css`
    position: fixed;
    z-index: 10;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    background: var(--overlay-bg);
  `,
  saveDialog: css`
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(440px, 100%);
    padding: 24px;
    box-sizing: border-box;
    border: 1px solid var(--border-color);
    border-radius: 12px;
    color: var(--text-primary);
    background: var(--surface-elevated);
    box-shadow: var(--shadow);

    h2 { margin: 0 0 10px; font-size: 18px; }
  `,
  dialogLabel: css`
    margin-top: 6px;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 600;
  `,
  dialogInput: css`
    width: 100%;
    min-height: 38px;
    padding: 0 10px;
    box-sizing: border-box;
    border: 1px solid var(--border-color);
    border-radius: 7px;
    outline: none;
    color: var(--text-primary);
    background: var(--input-bg);

    &:focus { border-color: var(--accent); box-shadow: 0 0 0 2px var(--focus-ring); }
  `,
  folderTree: css`
    display: flex;
    flex-direction: column;
    max-height: 210px;
    overflow: auto;
    border: 1px solid var(--border-color);
    border-radius: 7px;
    background: var(--input-bg);
  `,
  folderRow: css`
    display: flex;
    align-items: center;
    min-height: 34px;
    width: 100%;
    padding: 0 10px;
    box-sizing: border-box;
    border: 0;
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-primary);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-size: 12px;

    &:hover { background: var(--button-hover); }
  `,
  folderRowSelected: css`
    display: flex;
    align-items: center;
    min-height: 34px;
    width: 100%;
    padding: 0 10px;
    box-sizing: border-box;
    border: 0;
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-primary);
    background: var(--selection-bg);
    box-shadow: inset 3px 0 0 var(--accent);
    cursor: pointer;
    text-align: left;
    font-size: 12px;
  `,
  folderToggle: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 24px;
    width: 24px;
    height: 30px;
    padding: 0;
    border: 0;
    color: var(--text-secondary);
    background: transparent;
    cursor: pointer;
    font-size: 18px;
  `,
  folderIndent: css`
    display: inline-block;
    flex: 0 0 auto;
  `,
  folderEmpty: css`
    padding: 12px;
    color: var(--text-secondary);
    font-size: 12px;
  `,
  dialogError: css`
    margin-top: 4px;
    color: var(--danger);
    font-size: 12px;
    line-height: 1.4;
  `,
  dialogActions: css`
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 18px;
  `,
  dialogCancelButton: css`
    min-height: 34px;
    padding: 0 13px;
    border: 1px solid var(--border-color);
    border-radius: 7px;
    color: var(--text-primary);
    background: var(--button-bg);
    cursor: pointer;
  `,
  dialogSaveButton: css`
    min-height: 34px;
    padding: 0 14px;
    border: 1px solid var(--accent);
    border-radius: 7px;
    color: var(--accent-contrast);
    background: var(--accent);
    cursor: pointer;
    font-weight: 600;
    &:disabled { opacity: 0.65; cursor: wait; }
  `,
  themeSelector: css`
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--surface-secondary);
  `,
  presentationButton: css`
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    color: var(--text-secondary);
    background: var(--button-bg);
    cursor: pointer;
    font-size: 11px;
    font-weight: 500;
    transition: all 0.2s ease;

    &:hover {
      color: var(--text-primary);
      background: var(--button-hover);
      border-color: var(--accent);
    }
  `,
  presentationButtonActive: css`
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    color: var(--accent-contrast);
    background: var(--accent);
    cursor: pointer;
    font-size: 11px;
    font-weight: 600;
    box-shadow: 0 0 8px rgba(211, 59, 145, 0.4);
    transition: all 0.2s ease;

    &:hover {
      background: var(--accent-hover);
      border-color: var(--accent-hover);
    }
  `,
  workspacePresentation: css`
    display: flex;
    flex: 1;
    min-height: 0;
    gap: 0;
    padding: 2px 4px 0;
    box-sizing: border-box;
  `,
  themeButton: css`
    min-width: 56px;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: 7px;
    color: var(--text-secondary);
    background: transparent;
    cursor: pointer;
    font-size: 11px;
    &:hover { color: var(--text-primary); background: var(--button-hover); }
  `,
  themeButtonActive: css`
    min-width: 56px;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: 7px;
    color: var(--accent-contrast);
    background: var(--accent);
    cursor: pointer;
    font-size: 11px;
  `,
  workspace: css`
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
    gap: 8px;
    padding: 8px 8px 0;
    box-sizing: border-box;
  `,
  assetsPanel: css`
    display: flex;
    flex: 0 0 min(280px, 26vw);
    min-width: 220px;
    max-width: 320px;
    overflow: hidden;
    border: 0;
    background: var(--app-bg);
  `,
  assetsPanelCollapsed: css`
    display: flex;
    flex: 0 0 0;
    width: 0;
    min-width: 0;
    overflow: hidden;
    border: 0;
    background: var(--app-bg);
  `,
  globalModuleRail: css`
    display: flex;
    flex: 0 0 58px;
    min-width: 58px;
    min-height: 0;
    overflow: hidden;
  `,
  assetsRail: css`
    display: flex;
    flex-direction: column;
    align-items: center;
    flex: 1;
    gap: 8px;
    padding: 8px 4px;
    color: var(--text-secondary);
    background: var(--surface-secondary);
    border: 1px solid var(--border-color);
    border-radius: 10px;
    overflow: hidden;
  `,
  assetsRailItem: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--button-bg);
    color: var(--text-secondary);
  `,
  assetsRailButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--button-bg);
    color: var(--text-secondary);
    cursor: pointer;

    &:hover {
      color: var(--accent-hover, var(--text-primary));
      background: var(--button-hover);
      border-color: var(--accent, #b4167e);
    }
  `,
  assetsRailActive: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    color: var(--accent);
    background: var(--selection-bg);
    border: 1px solid var(--accent);
    border-radius: 10px;
    box-shadow: 0 0 0 3px var(--focus-ring);
    cursor: pointer;
  `,
  assetsRailCollapsedToggle: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    color: var(--text-secondary);
    background: var(--button-bg);
    border: 1px solid var(--border-color);
    border-radius: 10px;
    cursor: pointer;

    &:hover {
      color: var(--accent-hover, var(--text-primary));
      background: var(--button-hover);
      border-color: var(--accent, #b4167e);
    }
  `,
  assetsBody: css`
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--border-color);
    border-radius: 14px;
    background: var(--panel-bg);
  `,
  sheetsMenuSlot: css`
    display: flex;
    flex: 1;
    min-height: 0;
    height: 100%;
    flex-direction: column;
    overflow: hidden;
  `,
  assetsContent: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    overflow-x: hidden;
    overflow-y: auto;
  `,
  assetsPiSearch: css`
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  `,
  programmingPiSearch: css`
    display: flex;
    flex: 0 0 auto;
    flex-direction: column;
    gap: ${theme.spacing(0.5)};
    padding: ${theme.spacing(0.75, 1, 0.25)};
    border-bottom: 1px solid var(--border-color);
  `,
  programmingExpandedQuery: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
    max-height: 65dvh;
    overflow-y: auto;
    padding: 2px;

    ul { max-height: min(32dvh, 280px); }
  `,
  programmingPiHint: css`
    margin: 0;
    color: var(--text-secondary);
    font-size: 11px;
    line-height: 1.4;
  `,
  programmingQuery: css`
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(0.5)};
    padding: ${theme.spacing(0.75)};
    border: 1px solid var(--border-color);
    border-radius: 4px;
    background: var(--surface-secondary);
  `,
  programmingQueryHeader: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: ${theme.spacing(0.5, 1)};
  `,
  programmingLastValue: css`
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 26px;
    padding: 2px 0 2px 4px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    font-size: 11px;

    &:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    &[aria-checked="true"] > span {
      background: var(--accent);
      border-color: var(--accent);
    }
    &[aria-checked="true"] > span::after { transform: translateX(12px); background: var(--accent-contrast); }
  `,
  programmingSwitchTrack: css`
    position: relative;
    display: inline-block;
    flex: 0 0 auto;
    width: 30px;
    height: 17px;
    box-sizing: border-box;
    border: 1px solid var(--text-secondary);
    border-radius: 12px;
    background: var(--button-bg);

    &::after {
      content: '';
      position: absolute;
      left: 2px;
      top: 2px;
      width: 11px;
      height: 11px;
      border-radius: 50%;
      background: var(--text-secondary);
    }
  `,
  programmingTagImport: css`
    min-width: 0;
    border-top: 1px solid var(--border-color);

    summary {
      margin-top: ${theme.spacing(0.5)};
      padding: ${theme.spacing(0.5, 0.75)};
      border-radius: 4px;
      background: var(--button-bg);
      cursor: pointer;
      color: var(--text-primary);
      font-size: 12px;
      font-weight: 600;
    }
    textarea {
      display: block;
      box-sizing: border-box;
      width: 100%;
      min-height: 54px;
      padding: ${theme.spacing(0.75)};
      resize: vertical;
      border: 1px solid var(--border-color);
      border-radius: 4px;
      background: var(--input-bg);
      color: var(--text-primary);
      font: inherit;
      font-size: 12px;
    }
    textarea:focus-visible, summary:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
  `,
  programmingImportButton: css`
    display: block;
    margin-block: ${theme.spacing(0.75, 0.5)};
    margin-inline-start: auto;
    padding: ${theme.spacing(0.5, 1)};
    border: 1px solid var(--border-color);
    border-radius: 4px;
    background: var(--button-bg);
    color: var(--text-primary);
    font-size: 12px;
    cursor: pointer;

    &:hover:not(:disabled) { background: var(--button-hover); }
    &:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    &:disabled { opacity: 0.5; cursor: default; }
  `,
  programmingImportStatus: css`
    overflow-wrap: anywhere;
    color: var(--text-secondary);
    font-size: 11px;
    &:empty { display: none; }
  `,
  programmingQueryTitle: css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--text-primary);
    font-size: 12px;
    font-weight: ${theme.typography.fontWeightMedium};
  `,
  programmingQueryEmpty: css`
    color: var(--text-secondary);
    font-size: 11px;
    line-height: 1.35;
  `,
  programmingQueryActions: css`
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    font-size: 11px;

    label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
    input { margin: 0; accent-color: var(--accent); }
    button {
      min-height: 24px;
      padding: 2px 5px;
      border: 1px solid var(--border-color);
      border-radius: 4px;
      color: var(--text-primary);
      background: var(--button-bg);
      cursor: pointer;
      &:disabled { opacity: 0.5; cursor: default; }
    }
  `,
  programmingQueryList: css`
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 116px;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;

    li {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      padding: ${theme.spacing(0.25, 0.5)};
      border-radius: 3px;
      color: var(--text-primary);
      background: var(--button-bg);
      font-size: 11px;
    }
    label { display: flex; flex: 1; align-items: center; min-width: 0; gap: 5px; cursor: pointer; }
    input { flex: 0 0 auto; margin: 0; accent-color: var(--accent); }
    span { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button {
      flex: 0 0 28px;
      width: 28px;
      height: 28px;
      padding: 0;
      border: 0;
      border-radius: 3px;
      color: var(--text-secondary);
      background: transparent;
      cursor: pointer;
      font-size: 16px;
      line-height: 1;
      &:focus-visible { outline: 2px solid var(--accent); }
      &:hover { color: var(--text-primary); background: var(--button-hover); }
    }
  `,
  piSearchContent: css`
    display: flex;
    flex: 0 0 auto;
    min-height: 0;
    flex-direction: column;
    overflow: hidden;
  `,
  libraryTabContent: css`
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    &[hidden] { display: none; }
  `,
  calculationsTabContent: css`
    flex: 0 0 auto;
  `,
  assetsHeader: css`
    height: 72px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 0;
    padding: 0;
    color: var(--assets-header-text);
    background: var(--assets-header-bg);
    border-bottom: 1px solid var(--border-color);
    font-size: 14px;
    font-weight: ${theme.typography.fontWeightRegular};
    @container (min-width: 560px) {
      height: 105px;
      font-size: 24px;
    }
  `,
  assetsHeaderTab: css`
    display: flex;
    align-items: center;
    justify-content: flex-start;
    align-self: stretch;
    min-width: 0;
    flex: 1;
    gap: 5px;
    padding: 0 6px;
    border: 0;
    border-right: 1px solid var(--assets-header-divider);
    color: var(--assets-header-muted);
    background: transparent;
    cursor: pointer;
    font: inherit;
    white-space: nowrap;
    &:last-child { flex: 1.25; }
    &:last-child { border-right: 0; }
    &:hover { color: var(--assets-header-text); background: var(--button-hover); }
    @container (min-width: 560px) {
      gap: 20px;
      padding: 0 30px;
    }
  `,
  assetsHeaderTabActive: css`
    display: flex;
    align-items: center;
    justify-content: flex-start;
    align-self: stretch;
    min-width: 0;
    flex: 1;
    gap: 5px;
    padding: 0 6px;
    border: 0;
    border-right: 1px solid var(--assets-header-divider);
    color: #ffffff;
    background: linear-gradient(135deg, #b4167e 0%, #9d126e 100%);
    cursor: pointer;
    font: inherit;
    font-weight: ${theme.typography.fontWeightRegular};
    white-space: nowrap;
    &:last-child { flex: 1.25; }
    &:last-child { border-right: 0; }
    @container (min-width: 560px) {
      gap: 20px;
      padding: 0 30px;
    }
  `,
  assetsIcon: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 32px;
    width: 32px;
    height: 40px;
    color: currentColor;
    svg { width: 32px; height: 32px; stroke-width: 1.55; }
    @container (min-width: 560px) {
      flex-basis: 52px;
      width: 52px;
      height: 60px;
      svg { width: 52px; height: 52px; stroke-width: 1.45; }
    }
  `,
  assetsSectionHeader: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 39px;
    padding: ${theme.spacing(0.75, 1.25, 0.25, 1.5)};
  `,
  assetsSectionLabel: css`
    color: var(--text-secondary);
    font-size: 13px;
    font-weight: ${theme.typography.fontWeightMedium};
    letter-spacing: 0.01em;
  `,
  sectionCollapseButton: css`
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    padding: 0;
    border: 0;
    color: var(--text-secondary);
    background: transparent;
    cursor: pointer;
    &:hover { color: var(--text-primary); }
  `,
  piFilterButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--border-color);
    border-radius: 3px;
    background: var(--button-bg);
    color: var(--text-secondary);
    cursor: pointer;

    &:hover {
      color: var(--text-primary);
      background: var(--button-hover);
    }
  `,
  piFilterButtonActive: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--accent);
    border-radius: 3px;
    background: var(--selection-bg);
    color: var(--accent);
    cursor: pointer;
  `,
  editorArea: css`
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
  `,
  sqlDashboardWorkspace: css`
    position: relative;
    display: flex;
    flex: 1;
    min-width: 0;
    min-height: 0;
  `,
  connectionStatus: css`
    color: var(--text-secondary);
    font-size: 13px;
    white-space: nowrap;
  `,
  connectionStatusConnected: css`
    &::before {
      content: '';
      display: inline-block;
      width: 7px;
      height: 7px;
      margin-right: 6px;
      border-radius: 50%;
      background: var(--success);
      box-shadow: 0 0 0 2px rgba(74, 222, 128, 0.16);
    }
  `,
  viewHint: css`
    margin: ${theme.spacing(1.5)};
    color: var(--text-secondary);
    font-size: 11px;
    line-height: 1.45;
  `,
});

function DatabaseIcon() {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <ellipse cx="12" cy="5" rx="7" ry="3" />
    <path d="M5 5v7c0 1.7 3.1 3 7 3s7-1.3 7-3V5" />
    <path d="M5 12v7c0 1.7 3.1 3 7 3s7-1.3 7-3v-7" />
  </svg>;
}

function FilterIcon() {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 5h18" />
    <path d="M6 12h12" />
    <path d="M10 19h4" />
  </svg>;
}

function CubeIcon() {
  return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
    <path d="m4 7.5 8 4.5 8-4.5M12 12v9" />
  </svg>;
}

function FactoryIcon() {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 20V9l6 3V8l6 3V5h4v15" />
    <path d="M2 20h20M6 16v4M11 16v4M16 16v4M19 8h2v12" />
  </svg>;
}

function CalculatorIcon() {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <rect x="5" y="3" width="14" height="18" rx="2" />
    <path d="M8 7h8M8 11h2M14 11h2M8 15h2M14 15h2M8 18h2M14 18h2" />
  </svg>;
}

function SheetsIcon() {
  return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
  </svg>;
}

function ProgrammingIcon() {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m8 7-5 5 5 5" />
    <path d="m16 7 5 5-5 5" />
    <path d="m14 4-4 16" />
  </svg>;
}

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d={expanded ? 'm6 9 6 6 6-6' : 'm9 6 6 6-6 6'} />
  </svg>;
}

function getConnectionLabel(connection: PiConnectionState): string {
  switch (connection.status) {
    case 'checking':
      return 'PI System: Verificando';
    case 'connected':
      return `PI System: Conectado (${connection.dataSource?.name ?? ''})`;
    case 'error':
      return `PI System: ${connection.diagnostic ?? 'Data Source indisponível'}`;
    case 'not-configured':
      return `PI System: ${connection.diagnostic ?? 'Data Source não configurada'}`;
  }
}

function getTrendBindingCacheKey(binding: { dataSourceUid: string; serverPath: string; pointName: string }): string {
  return `${binding.dataSourceUid}\u0000${binding.serverPath}\u0000${binding.pointName}`;
}

function PresentationIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <line x1="8" y1="21" x2="16" y2="21" />
      <line x1="12" y1="17" x2="12" y2="21" />
      <path d="M7 10l3 3 7-7" />
    </svg>
  );
}

function RefreshIcon() {
  return <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M19 7v5h-5" /><path d="M18 12a7 7 0 1 1-2-5" /></svg>;
}
