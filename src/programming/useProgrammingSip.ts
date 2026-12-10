import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OracleApiError, ensureOracleSession, getOracleSessionStatus, runDisplaySipQuery, runOracleQuery, type DisplaySipAccess, type OracleConnectParams, type OracleQueryResponse } from '../components/SqlQuery/oracleApi';
import type { ProgrammingSipConfig, ProgrammingSipContext, ProgrammingSipStatus } from './ProgrammingTypes';

const EMPTY_SIP: ProgrammingSipContext = {
  enabled: false,
  status: 'disabled',
  columns: [],
  rows: [],
  rowCount: 0,
  truncated: false,
};

const runtimeResultCache = new Map<string, { queryKey: string; data: ProgrammingSipContext }>();
const RUNTIME_CACHE_LIMIT = 10;

export function programmingSipQueryKey(config: ProgrammingSipConfig | undefined, range?: { from: number; to: number }): string {
  const params = config?.params ?? {};
  const temporalNames = new Set(['from', 'start', 'start_date', 'data_inicio', 'data_inicial', 'data_ini', 'to', 'end', 'end_date', 'data_fim', 'data_final']);
  const usesRange = findSqlBindNames(config?.sql ?? '').some((name) => temporalNames.has(name.toLowerCase()));
  return JSON.stringify([
    config?.sql ?? '',
    config?.maxRows ?? 200,
    Object.keys(params).sort().map((key) => [key, params[key]]),
    usesRange && range ? [range.from, range.to] : null,
  ]);
}

export function cacheProgrammingSipResult(elementId: string, config: ProgrammingSipConfig | undefined, queryKey: string, data: ProgrammingSipContext, range?: { from: number; to: number }): void {
  if (!elementId || data.status !== 'success' || !config?.enabled || queryKey !== programmingSipQueryKey(config, range)) {return;}
  runtimeResultCache.delete(elementId);
  runtimeResultCache.set(elementId, { queryKey, data: { ...data, rows: data.rows.map((row) => ({ ...row })), columns: [...data.columns] } });
  while (runtimeResultCache.size > RUNTIME_CACHE_LIMIT) {
    const oldest = runtimeResultCache.keys().next().value;
    if (oldest === undefined) {break;}
    runtimeResultCache.delete(oldest);
  }
}

export function getCachedProgrammingSipResult(elementId: string, config: ProgrammingSipConfig | undefined, range?: { from: number; to: number }): ProgrammingSipContext | undefined {
  const entry = runtimeResultCache.get(elementId);
  if (!entry || !config?.enabled || entry.queryKey !== programmingSipQueryKey(config, range)) {return undefined;}
  runtimeResultCache.delete(elementId);
  runtimeResultCache.set(elementId, entry);
  return entry.data;
}

export function clearCachedProgrammingSipResult(elementId: string): void {
  runtimeResultCache.delete(elementId);
}

export function parametersWithDisplayRange(
  sql: string,
  configured: Record<string, unknown> = {},
  range?: { from: number; to: number },
): Record<string, unknown> {
  const params = { ...configured };
  if (!range || !Number.isFinite(range.from) || !Number.isFinite(range.to)) {return params;}
  const names = findSqlBindNames(sql);
  const startNames = new Set(['from', 'start', 'start_date', 'data_inicio', 'data_inicial', 'data_ini']);
  const endNames = new Set(['to', 'end', 'end_date', 'data_fim', 'data_final']);
  names.forEach((name) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {return;}
    const normalized = name.toLowerCase();
    if (startNames.has(normalized)) {params[name] = new Date(range.from).toISOString();}
    if (endNames.has(normalized)) {params[name] = new Date(range.to).toISOString();}
  });
  return params;
}

function findSqlBindNames(sql: string): string[] {
  const names: string[] = [];
  let index = 0;
  let quote: "'" | '"' | undefined;
  while (index < sql.length) {
    const char = sql[index];
    const next = sql[index + 1];
    if (quote) {
      if (char === quote && next === quote) {index += 2;}
      else {
        if (char === quote) {quote = undefined;}
        index += 1;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      index += 1;
      continue;
    }
    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', index + 2);
      index = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', index + 2);
      index = end === -1 ? sql.length : end + 2;
      continue;
    }
    if (char === ':' && next !== ':' && /[A-Za-z]/.test(next ?? '')) {
      const match = sql.slice(index + 1).match(/^[A-Za-z][A-Za-z0-9_$#]*/);
      if (match) {
        names.push(match[0]);
        index += match[0].length + 1;
        continue;
      }
    }
    index += 1;
  }
  return names;
}

function getColumns(result: OracleQueryResponse): string[] {
  return result.columns ?? Object.keys(result.rows[0] ?? {});
}

function messageFor(error: unknown): { status: ProgrammingSipStatus; message: string } {
  if (error instanceof OracleApiError) {
    if (error.code === 'SIP_SESSION_EXPIRED') {return { status: 'expired', message: error.message };}
    if (error.code === 'SIP_DATABASE_UNAVAILABLE' || error.code === 'SIP_NETWORK_ERROR' || error.code === 'SIP_REQUEST_TIMEOUT') {
      return { status: 'unavailable', message: error.message };
    }
    return { status: 'error', message: error.message };
  }
  return { status: 'error', message: 'Não foi possível executar a consulta SIP.' };
}

export function useProgrammingSip(
  config: ProgrammingSipConfig | undefined,
  options: { refreshKey?: string | number; range?: { from: number; to: number }; automatic?: boolean; followDisplayRefresh?: boolean; sessionKey?: string | number; displayAccess?: DisplaySipAccess; elementId?: string } = {},
  initialData?: ProgrammingSipContext,
) {
  const enabled = config?.enabled === true;
  const sql = config?.sql ?? '';
  const { displayAccess, elementId } = options;
  const hasQuery = Boolean((displayAccess && elementId) || sql.trim());
  const maxRows = config?.maxRows ?? 200;
  const refreshMode = options.followDisplayRefresh ? 'display' : config?.refreshMode ?? 'display';
  const refreshIntervalMs = Math.max(30_000, Math.min(config?.refreshIntervalMs ?? 60_000, 3_600_000));
  const queryKey = programmingSipQueryKey(config, options.range);
  const requestKey = JSON.stringify([queryKey, options.sessionKey ?? null, displayAccess?.dashboardUid, displayAccess?.accessToken, elementId]);
  const [connectionStatus, setConnectionStatus] = useState<ProgrammingSipStatus>(enabled ? 'checking' : 'disabled');
  const [data, setData] = useState<ProgrammingSipContext>(() => enabled && initialData ? { ...initialData, enabled: true } : EMPTY_SIP);
  const [isExecuting, setIsExecuting] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const executingRef = useRef(false);
  const rangeFrom = options.range?.from;
  const rangeTo = options.range?.to;
  const previousRequestKeyRef = useRef(requestKey);

  useEffect(() => {
    if (previousRequestKeyRef.current === requestKey) {return;}
    previousRequestKeyRef.current = requestKey;
    controllerRef.current?.abort();
    controllerRef.current = null;
    executingRef.current = false;
    setIsExecuting(false);
    setData({ ...EMPTY_SIP, enabled, status: enabled ? (connectionStatus === 'connected' ? 'connected' : 'checking') : 'disabled' });
  }, [connectionStatus, enabled, requestKey]);

  useEffect(() => {
    if (!enabled) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      executingRef.current = false;
      setIsExecuting(false);
      setConnectionStatus('disabled');
      setData(EMPTY_SIP);
      return;
    }
    if (displayAccess && elementId) {
      setConnectionStatus('connected');
      return;
    }
    const controller = new AbortController();
    setConnectionStatus('checking');
    getOracleSessionStatus(controller.signal)
      .then(() => {
        if (controller.signal.aborted) {return;}
        setConnectionStatus('connected');
        setData((current) => ({ ...current, enabled: true, status: current.rows.length ? 'success' : 'connected' }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {return;}
        const state = messageFor(error);
        setConnectionStatus(state.status === 'expired' ? 'disconnected' : 'unavailable');
        setData((current) => ({ ...current, enabled: true, status: state.status, message: state.message, stale: current.rows.length > 0 }));
      });
    return () => controller.abort();
  }, [displayAccess, elementId, enabled, requestKey]);

  const connect = useCallback(async (credentials: OracleConnectParams) => {
    setConnectionStatus('connecting');
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    try {
      await ensureOracleSession(credentials, controller.signal);
      if (controller.signal.aborted || controllerRef.current !== controller) {return false;}
      setConnectionStatus('connected');
      setData((current) => ({ ...current, enabled: true, status: current.rows.length ? 'success' : 'connected', message: undefined }));
      return true;
    } catch (error) {
      if (controller.signal.aborted || controllerRef.current !== controller) {return false;}
      const state = messageFor(error);
      setConnectionStatus(state.status === 'expired' ? 'disconnected' : state.status === 'unavailable' ? 'unavailable' : 'disconnected');
      setData((current) => ({ ...current, enabled: true, status: state.status, message: state.message, stale: current.rows.length > 0 }));
      return false;
    } finally {
      if (controllerRef.current === controller) {controllerRef.current = null;}
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled || !hasQuery || executingRef.current) {return false;}
    executingRef.current = true;
    setIsExecuting(true);
    setData((current) => ({ ...current, enabled: true, status: 'running', message: undefined }));
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    try {
      let result;
      if (displayAccess && elementId) {
        const range = rangeFrom !== undefined && rangeTo !== undefined ? { from: rangeFrom, to: rangeTo } : undefined;
        result = await runDisplaySipQuery(displayAccess, elementId, range, controller.signal);
      } else {
        await getOracleSessionStatus(controller.signal);
        if (controller.signal.aborted || controllerRef.current !== controller) {return false;}
        result = await runOracleQuery({
          sql: sql.trim(),
          max_rows: maxRows,
          params: parametersWithDisplayRange(sql, config?.params, rangeFrom !== undefined && rangeTo !== undefined ? { from: rangeFrom, to: rangeTo } : undefined),
          signal: controller.signal,
        });
      }
      if (controller.signal.aborted || controllerRef.current !== controller) {return false;}
      setConnectionStatus('connected');
      const updatedAt = new Date().toISOString();
      setData({
        enabled: true,
        status: 'success',
        columns: getColumns(result),
        rows: result.rows,
        rowCount: result.row_count,
        truncated: result.truncated === true,
        updatedAt,
      });
      return true;
    } catch (error) {
      if (controller.signal.aborted || controllerRef.current !== controller) {return false;}
      const state = messageFor(error);
      setConnectionStatus(state.status === 'expired' ? 'disconnected' : state.status === 'unavailable' ? 'unavailable' : 'connected');
      setData((current) => ({ ...current, enabled: true, status: state.status, message: state.message, stale: current.rows.length > 0 }));
      return false;
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        executingRef.current = false;
        setIsExecuting(false);
      }
    }
  }, [config?.params, displayAccess, elementId, enabled, hasQuery, maxRows, rangeFrom, rangeTo, sql]);

  const refreshLatest = useRef(refresh);
  useEffect(() => {
    refreshLatest.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (options.followDisplayRefresh && enabled && hasQuery && options.automatic) {
      void refreshLatest.current();
    }
  }, [enabled, hasQuery, options.automatic, options.followDisplayRefresh, options.refreshKey, requestKey]);

  useEffect(() => {
    if (options.followDisplayRefresh || !enabled || !options.automatic || !hasQuery) {return;}
    if (refreshMode === 'display') {
      void refresh();
      return;
    }
    if (refreshMode === 'interval') {
      void refresh();
      const timer = window.setInterval(() => void refresh(), refreshIntervalMs);
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [enabled, hasQuery, options.automatic, options.followDisplayRefresh, options.refreshKey, refresh, refreshIntervalMs, refreshMode]);

  const manualRefresh = useCallback(() => {
    return refresh();
  }, [refresh]);

  const clear = useCallback(() => {
    controllerRef.current?.abort();
    setData(EMPTY_SIP);
  }, []);

  const context = useMemo(() => enabled ? { ...data, enabled: true } : EMPTY_SIP, [data, enabled]);
  return {
    connectionStatus,
    data: context,
    queryKey,
    isExecuting,
    connect,
    refresh: manualRefresh,
    clear,
  };
}

export type ProgrammingSipRuntime = ReturnType<typeof useProgrammingSip>;
