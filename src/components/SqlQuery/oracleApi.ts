export const SIP_CONNECTION_PROFILE = 'sip';
export const SIP_DEFAULT_MAX_ROWS = 200;
export const SIP_HARD_MAX_ROWS = 2000;

export interface OracleConnectParams {
  connectionProfile?: typeof SIP_CONNECTION_PROFILE;
  username: string;
  password?: string;
}

export interface OracleSession {
  connected: true;
  request_id?: string;
}

export interface OracleSessionStatus {
  connected: true;
}

export interface OracleQueryParams {
  sql: string;
  max_rows?: number;
  params?: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface OracleQueryResponse {
  columns?: string[];
  rows: Array<Record<string, unknown>>;
  row_count: number;
  max_rows: number;
  truncated?: boolean;
  request_id?: string;
}

export interface DisplaySipAccess {
  dashboardUid: string;
  accessToken?: string;
}

interface SipErrorEnvelope {
  detail?: string | { code?: string; request_id?: string };
  code?: string;
  request_id?: string;
}

declare global {
  interface Window {
    __PIMS_SIP_API_BASE_URL__?: string;
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  SIP_AUTH_FAILED: 'Usuário ou senha inválidos.',
  SIP_ACCOUNT_LOCKED: 'A conta Oracle está bloqueada. Contate o DBA.',
  SIP_PASSWORD_EXPIRED: 'A senha da conta Oracle expirou.',
  SIP_SESSION_EXPIRED: 'A sessão SIP expirou. Conecte-se novamente.',
  SIP_QUERY_REJECTED: 'A consulta foi rejeitada pela política de leitura do SIP.',
  SIP_QUERY_TIMEOUT: 'A consulta excedeu o tempo máximo permitido.',
  SIP_QUERY_LIMIT: 'O limite de consultas ou resultados foi atingido.',
  SIP_DATABASE_UNAVAILABLE: 'O serviço SIP está indisponível no momento.',
  SIP_INVALID_PARAMETERS: 'Os parâmetros informados são inválidos.',
  SIP_RATE_LIMIT: 'Muitas solicitações. Aguarde e tente novamente.',
  SIP_ORIGIN_REJECTED: 'A origem desta solicitação não é permitida.',
  SIP_REQUEST_FAILED: 'Não foi possível completar a operação no serviço SIP.',
};

export class OracleApiError extends Error {
  constructor(message: string, readonly code: string, readonly requestId?: string, readonly status?: number) {
    super(message);
    this.name = 'OracleApiError';
  }
}

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined' && window.__PIMS_SIP_API_BASE_URL__) {
    return window.__PIMS_SIP_API_BASE_URL__.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return `${window.location.protocol}//${window.location.hostname}:8085`;
  }
  return 'http://localhost:8085';
}

function finiteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function assertJsonResponse(response: Response): void {
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    throw new OracleApiError('Resposta inválida recebida do serviço SIP.', 'SIP_INVALID_RESPONSE', undefined, response.status);
  }
}

async function parseError(response: Response): Promise<OracleApiError> {
  let envelope: SipErrorEnvelope | undefined;
  if (response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    envelope = await response.json().catch(() => undefined) as SipErrorEnvelope | undefined;
  }
  const detail = envelope?.detail;
  let code: string;
  let requestId: string | undefined;
  let rawMsg: string | undefined;

  if (typeof detail === 'object' && detail !== null) {
    const d = detail as Record<string, unknown>;
    code = typeof d.code === 'string' ? d.code : (response.status === 401 ? 'SIP_AUTH_FAILED' : response.status === 429 ? 'SIP_RATE_LIMIT' : 'SIP_REQUEST_FAILED');
    requestId = typeof d.request_id === 'string' ? d.request_id : undefined;
    if (typeof d.msg === 'string') {rawMsg = d.msg;}
  } else if (typeof detail === 'string') {
    code = response.status === 401 ? 'SIP_AUTH_FAILED' : response.status === 429 ? 'SIP_RATE_LIMIT' : 'SIP_REQUEST_FAILED';
    rawMsg = detail;
  } else {
    code = envelope?.code || (response.status === 401 ? 'SIP_AUTH_FAILED' : response.status === 429 ? 'SIP_RATE_LIMIT' : 'SIP_REQUEST_FAILED');
    requestId = envelope?.request_id;
  }

  requestId = requestId || response.headers.get('x-request-id') || undefined;
  const statusFallback = response.status === 404
    ? 'Serviço SIP não encontrado (404). Verifique se o serviço está ativo na porta 8085.'
    : (response.status >= 500 ? 'Erro interno no serviço SIP.' : undefined);
  const friendlyMsg = rawMsg || ERROR_MESSAGES[code] || statusFallback || 'A operação SIP não pôde ser concluída.';
  const support = requestId ? ` (Código de suporte: ${requestId})` : '';
  return new OracleApiError(`${friendlyMsg}${support}`, code, requestId, response.status);
}

async function sipFetch(path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const abortFromExternal = () => controller.abort();
  externalSignal?.addEventListener('abort', abortFromExternal, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${getApiBaseUrl()}${path}`, {
      ...init,
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', ...(init.headers || {}) },
    });
    if (!response.ok) {
      throw await parseError(response);
    }
    assertJsonResponse(response);
    return response;
  } catch (error) {
    if (error instanceof OracleApiError) {
      throw error;
    }
    if (controller.signal.aborted) {
      throw new OracleApiError('A operação SIP excedeu o tempo limite.', 'SIP_REQUEST_TIMEOUT');
    }
    throw new OracleApiError('Não foi possível comunicar com o serviço SIP.', 'SIP_NETWORK_ERROR');
  } finally {
    window.clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', abortFromExternal);
  }
}

export async function createOracleSession(params: OracleConnectParams, signal?: AbortSignal): Promise<OracleSession> {
  const response = await sipFetch('/connect', {
    method: 'POST',
    signal,
    body: JSON.stringify({
      connectionProfile: SIP_CONNECTION_PROFILE,
      username: params.username,
      password: params.password || '',
    }),
  }, 30_000);
  const data = await response.json() as Partial<OracleSession>;
  if (data.connected !== true) {
    throw new OracleApiError('Resposta inválida recebida do serviço SIP.', 'SIP_INVALID_RESPONSE');
  }
  return data as OracleSession;
}

/** Checks the HttpOnly SIP cookie on the server; no credentials or session token reach JavaScript. */
export async function getOracleSessionStatus(signal?: AbortSignal): Promise<OracleSessionStatus> {
  const response = await sipFetch('/session', { method: 'GET', signal }, 8_000);
  const data = await response.json() as Partial<OracleSessionStatus>;
  if (data.connected !== true) {
    throw new OracleApiError('A sessão SIP precisa ser iniciada novamente.', 'SIP_SESSION_EXPIRED');
  }
  return { connected: true };
}

/** Reuses the current browser session, creating one only when the server confirms it is expired. */
export async function ensureOracleSession(params: OracleConnectParams, signal?: AbortSignal): Promise<OracleSessionStatus> {
  try {
    return await getOracleSessionStatus(signal);
  } catch (error) {
    if (!(error instanceof OracleApiError) || error.code !== 'SIP_SESSION_EXPIRED') {
      throw error;
    }
  }
  await createOracleSession(params, signal);
  try {
    return await getOracleSessionStatus(signal);
  } catch (error) {
    if (error instanceof OracleApiError && error.code === 'SIP_SESSION_EXPIRED' && window.location.protocol === 'http:') {
      throw new OracleApiError('Abra o Grafana por HTTPS para iniciar a sessão pessoal do SIP.', error.code, error.requestId, error.status);
    }
    throw error;
  }
}

export async function closeOracleSession(signal?: AbortSignal): Promise<void> {
  await sipFetch('/disconnect', { method: 'POST', signal, body: '{}' }, 8_000).catch(() => {
    // Best-effort cleanup; the server also expires abandoned sessions.
  });
}

export async function runOracleQuery(params: OracleQueryParams): Promise<OracleQueryResponse> {
  const requestedRows = Number(params.max_rows ?? SIP_DEFAULT_MAX_ROWS);
  const maxRows = Number.isFinite(requestedRows)
    ? Math.min(SIP_HARD_MAX_ROWS, Math.max(1, Math.trunc(requestedRows)))
    : SIP_DEFAULT_MAX_ROWS;
  const response = await sipFetch('/query', {
    method: 'POST',
    signal: params.signal,
    body: JSON.stringify({ sql: params.sql, max_rows: maxRows, params: params.params || {} }),
  }, 35_000);
  return parseQueryResult(response);
}

interface SipDisplayRange {
  from: number;
  to: number;
}

function serializeDisplayRange(range?: SipDisplayRange) {
  return range && Number.isFinite(range.from) && Number.isFinite(range.to) && range.from < range.to
    ? { start: Math.trunc(range.from), end: Math.trunc(range.to) }
    : undefined;
}

export async function runDisplaySipQuery(access: DisplaySipAccess, elementId: string, range?: SipDisplayRange, signal?: AbortSignal) {
  const type = access.accessToken ? 'public' : 'private';
  const path = `/display-query/${type}/${encodeURIComponent(access.dashboardUid)}/${encodeURIComponent(elementId)}`;
  const response = await sipFetch(path, {
    method: 'POST',
    signal,
    body: JSON.stringify({ accessToken: access.accessToken, range: serializeDisplayRange(range) }),
  }, 35_000);
  return parseQueryResult(response);
}

export async function getDisplaySipRevision(dashboardUid: string, elementId: string, approve = false, range?: SipDisplayRange): Promise<string> {
  const action = approve ? 'approve' : 'revision';
  const path = `/display-query/${action}/${encodeURIComponent(dashboardUid)}/${encodeURIComponent(elementId)}`;
  const response = await sipFetch(path, { method: 'POST', body: JSON.stringify({ range: serializeDisplayRange(range) }) }, 35_000);
  const data = await response.json();
  if (typeof data?.revision !== 'string' || !/^[a-f0-9]{64}$/.test(data.revision)) {
    throw new OracleApiError('Resposta inválida recebida do serviço SIP.', 'SIP_INVALID_RESPONSE');
  }
  return data.revision;
}

export async function authorizePublicDisplaySip(dashboardUid: string): Promise<void> {
  await sipFetch(`/display-query/share/${encodeURIComponent(dashboardUid)}`, {
    method: 'POST',
    body: '{}',
  }, 12_000);
}

async function parseQueryResult(response: Response): Promise<OracleQueryResponse> {
  const data = await response.json() as Partial<OracleQueryResponse>;
  if (!Array.isArray(data.rows) || !finiteNonNegative(data.row_count) || !finiteNonNegative(data.max_rows)
    || (data.columns !== undefined && (!Array.isArray(data.columns) || data.columns.some((column) => typeof column !== 'string')))) {
    throw new OracleApiError('Resposta inválida recebida do serviço SIP.', 'SIP_INVALID_RESPONSE');
  }
  if (data.rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new OracleApiError('Resposta inválida recebida do serviço SIP.', 'SIP_INVALID_RESPONSE');
  }
  return data as OracleQueryResponse;
}
