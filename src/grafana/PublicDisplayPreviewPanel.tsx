import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { css, cx } from '@emotion/css';
import type { PanelProps } from '@grafana/data';
import { locationService } from '@grafana/runtime';
import { TimeRangeBar } from '../components/TimeRangeBar/TimeRangeBar';
import { DisplaySurface } from '../display/components/DisplayEditor/DisplaySurface';
import type { DisplayDocument } from '../display/displayDocument';
import { visualizationThemeDark, visualizationThemeLight } from '../display/visualizationTheme';
import { PROGRAMMING_TYPE, type ProgrammingElement } from '../display/createProgramming';
import type { PiTrendSeriesResult } from '../pi/piDataSource';
import { getRefreshIntervalMs, REFRESH_INTERVAL_OPTIONS } from '../time/timeRange';
import { getPublicPiPointValues, getPublicPiTrendResults, getPublicProgrammingPoints, type PublicDataFrame } from './publicProgrammingData';
import type { NativeShareOptions } from './nativeShareDashboard';
import { displayTimeExpression, updateTimeRangeOrRefresh } from './publicDashboardTime';

const noElementSelection = () => undefined;
const noElementSelectionMany = () => undefined;
const noPointerAction = () => undefined;

export function updatePublicDashboardTime(selection: { startExpression: string; endExpression: string; range: { from: number; to: number } }): void {
  updateTimeRangeOrRefresh(selection, locationService.getSearch(), (query) => locationService.partial(query), () => window.location.reload());
}

function setPublicRefresh(interval: string): void {
  const url = new URL(window.location.href);
  if (interval) {
    url.searchParams.set('refresh', interval);
  } else {
    url.searchParams.delete('refresh');
  }
  window.location.replace(url.href);
}

function initialTheme(): 'light' | 'dark' {
  return new URLSearchParams(window.location.search).get('pimsTheme') === 'light' ? 'light' : 'dark';
}

const styles = {
  root: css({
    boxSizing: 'border-box', display: 'flex', flexDirection: 'column', width: '100%', height: '100%',
    minWidth: 0, minHeight: 0, overflow: 'hidden', color: 'var(--text-primary)', background: 'var(--app-bg)',
    '&:fullscreen': { width: '100vw', height: '100vh' },
  }),
  toolbar: css({
    boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
    flexWrap: 'wrap', gap: 8, padding: '5px 10px', background: 'var(--panel-header-bg)',
    '& button, & select': {
      boxSizing: 'border-box', minHeight: 28, lineHeight: '20px', color: 'inherit',
      background: 'var(--button-bg)', border: '1px solid var(--border-color)', borderRadius: 5, padding: '3px 8px',
    },
    '& button[aria-pressed="true"]': { borderColor: 'var(--accent)' },
  }),
  canvas: css({ flex: '1 1 auto', minHeight: 0, minWidth: 0, overflow: 'hidden' }),
  publicPresentation: css({ position: 'fixed', inset: 0, zIndex: 20000, width: '100vw', height: '100vh' }),
};

export function PublicDisplayPreviewPanel({ data, options, timeRange }: PanelProps<NativeShareOptions>) {
  const document = options.display as DisplayDocument | undefined;
  const frames = data.series as unknown as PublicDataFrame[];
  const panelRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState(initialTheme);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPublicPresentation, setIsPublicPresentation] = useState(() => window.location.pathname.includes('/public-dashboards/'));

  useEffect(() => {
    if (window.location.pathname.includes('/public-dashboards/')) {
      const search = new URLSearchParams(window.location.search);
      if (!search.has('kiosk') || !search.has('autofitpanels')) {
        locationService.partial({ kiosk: '1', autofitpanels: 'true' });
      }
    }
    const onFullscreenChange = () => setIsFullscreen(window.document.fullscreenElement === panelRef.current);
    window.document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => window.document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const setDisplayTheme = (next: 'light' | 'dark') => {
    const url = new URL(window.location.href);
    url.searchParams.set('pimsTheme', next);
    window.history.replaceState(window.history.state, '', url);
    setTheme(next);
  };

  const togglePresentation = async () => {
    if (isPublicPresentation) {
      setIsPublicPresentation(false);
    } else if (window.document.fullscreenElement === panelRef.current) {
      await window.document.exitFullscreen();
    } else if (window.location.pathname.includes('/public-dashboards/')) {
      setIsPublicPresentation(true);
    } else {
      await panelRef.current?.requestFullscreen();
    }
  };

  const range = useMemo(() => ({ from: timeRange.from.valueOf(), to: timeRange.to.valueOf() }), [timeRange]);
  const selection = useMemo(() => ({
    startExpression: displayTimeExpression(timeRange.raw.from, range.from),
    endExpression: displayTimeExpression(timeRange.raw.to, range.to), range,
  }), [range, timeRange.raw.from, timeRange.raw.to]);
  const refreshKey = String(data.request?.requestId ?? data.series.map((frame) => frame.refId ?? '').join('|'));
  const refIds = useMemo(() => options.refIds ?? {}, [options.refIds]);
  const limitRefIds = useMemo(() => options.limitRefIds ?? [], [options.limitRefIds]);
  const sipDashboardUid = options.sipDashboardUid;
  const sipAccessToken = /\/public-dashboards\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(window.location.pathname)?.[1];
  const displaySipAccess = useMemo(() => sipDashboardUid && sipAccessToken
    ? { dashboardUid: sipDashboardUid, accessToken: sipAccessToken }
    : undefined, [sipAccessToken, sipDashboardUid]);

  const publicProgrammingPoints = useMemo(() => Object.fromEntries(
    (document?.elements ?? []).filter((element): element is ProgrammingElement => element.type === PROGRAMMING_TYPE)
      .map((element) => [element.id, getPublicProgrammingPoints(element, frames, refIds, range, limitRefIds)]),
  ), [document, frames, range, refIds, limitRefIds]);

  const loadTrend = useCallback(async (
    bindings: ReadonlyArray<import('../pi/piPointBinding').PiPointBinding>,
    _publish?: (results: Record<string, PiTrendSeriesResult>) => void,
    _queryOptions?: { maxDataPoints: number },
  ) => getPublicPiTrendResults(bindings, frames, refIds, range), [frames, range, refIds]);

  const loadHistorical = useCallback(async (
    bindings: ReadonlyArray<import('../pi/piPointBinding').PiPointBinding>, requestedRange: { from: number; to: number },
  ) => getPublicPiTrendResults(bindings, frames, refIds, requestedRange), [frames, refIds]);

  const loadValues = useCallback(async (bindings: ReadonlyArray<import('../pi/piPointBinding').PiPointBinding>) => (
    getPublicPiPointValues(bindings, frames, refIds, range)
  ), [frames, range, refIds]);

  const refresh = new URLSearchParams(window.location.search).get('refresh') ?? '';
  const [sipRefreshCount, setSipRefreshCount] = useState(0);
  useEffect(() => {
    const intervalMs = getRefreshIntervalMs(refresh);
    if (!displaySipAccess || !intervalMs) {
      return;
    }
    const timer = window.setInterval(() => setSipRefreshCount((count) => count + 1), intervalMs);
    return () => window.clearInterval(timer);
  }, [displaySipAccess, refresh]);
  const supportedRefresh = REFRESH_INTERVAL_OPTIONS.filter((option) => option.value !== 'adaptativa');
  if (!document) {
    return <div role="alert">O dashboard público não contém um display PIMS Vision.</div>;
  }

  const content = (
    <div ref={panelRef} data-testid="public-display-preview-panel" data-display-theme={theme}
      className={cx(styles.root, theme === 'light' ? visualizationThemeLight : visualizationThemeDark, isPublicPresentation && styles.publicPresentation)}>
      <div className={styles.toolbar} role="group" aria-label="Controles do display público">
        <button type="button" aria-pressed={isFullscreen || isPublicPresentation} onClick={togglePresentation}>{isFullscreen || isPublicPresentation ? 'Sair da apresentação' : 'Apresentação'}</button>
        <button type="button" aria-pressed={theme === 'dark'} onClick={() => setDisplayTheme('dark')}>Escuro</button>
        <button type="button" aria-pressed={theme === 'light'} onClick={() => setDisplayTheme('light')}>Claro</button>
        <label>Atualização automática{' '}
          <select aria-label="Atualização automática" value={supportedRefresh.some(({ value }) => value === refresh) ? refresh : ''}
            onChange={(event) => setPublicRefresh(event.target.value)}>
            {supportedRefresh.map(({ label, value }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <div className={styles.canvas}>
        <DisplaySurface document={document} editable={false} fitToContainer selectedElementId={null} selectedElementIds={[]}
          onSelect={noElementSelection} onSelectMany={noElementSelectionMany} onStartDrag={noPointerAction}
          onStartResize={noPointerAction} onPointerMove={noPointerAction} onPointerEnd={noPointerAction}
          loadValues={loadValues} loadTrend={loadTrend} loadHistoricalValues={loadHistorical}
          loadTableHistorical={loadHistorical} trendRefreshKey={refreshKey} trendTimeRange={range}
          timeRangeIsLive={selection.endExpression === '*'} publicProgrammingPoints={publicProgrammingPoints}
          displaySipAccess={displaySipAccess}
          programmingSipRefreshKey={`${selection.startExpression}:${selection.endExpression}:${sipRefreshCount}`} />
      </div>
      <TimeRangeBar selection={selection} onChange={updatePublicDashboardTime} compact presentationMode preciseDuration />
    </div>
  );
  return isPublicPresentation ? createPortal(content, window.document.body) : content;
}
