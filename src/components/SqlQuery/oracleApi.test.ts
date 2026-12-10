import { closeOracleSession, createOracleSession, ensureOracleSession, getApiBaseUrl, getOracleSessionStatus, runOracleQuery } from './oracleApi';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: '',
    headers: new Headers({ 'content-type': 'application/json', 'x-request-id': 'request-123' }),
    json: async () => body,
  } as Response;
}

describe('oracleApi security contract', () => {
  beforeEach(() => {
    global.fetch = jest.fn();
  });

  it('uses the same-origin production endpoint or local fallback without exposing Oracle topology', () => {
    window.__PIMS_SIP_API_BASE_URL__ = '/api/sip';
    expect(getApiBaseUrl()).toBe('/api/sip');
    delete window.__PIMS_SIP_API_BASE_URL__;
    expect(getApiBaseUrl()).toBe('http://localhost:8085');
  });

  it('connects by registered profile and never sends a DSN', async () => {
    window.__PIMS_SIP_API_BASE_URL__ = '/api/sip';
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ connected: true }));
    await createOracleSession({ username: 'TEST_USER', password: 'TEST_PASSWORD' });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('/api/sip/connect');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(init.body)).toEqual({ connectionProfile: 'sip', username: 'TEST_USER', password: 'TEST_PASSWORD' });
    expect(init.body).not.toContain('dsn');
    delete window.__PIMS_SIP_API_BASE_URL__;
  });

  it('does not place a session token in query or disconnect URLs', async () => {
    window.__PIMS_SIP_API_BASE_URL__ = '/api/sip';
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(jsonResponse({ rows: [], row_count: 0, max_rows: 200 }))
      .mockResolvedValueOnce(jsonResponse({ status: 'ok' }));
    await runOracleQuery({ sql: 'SELECT 1 FROM DUAL', max_rows: 999999 });
    await closeOracleSession();
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe('/api/sip/query');
    expect((global.fetch as jest.Mock).mock.calls[1][0]).toBe('/api/sip/disconnect');
    expect(JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
      sql: 'SELECT 1 FROM DUAL', max_rows: 2000, params: {},
    });
    delete window.__PIMS_SIP_API_BASE_URL__;
  });

  it('verifies the HttpOnly session through the service without returning a token', async () => {
    window.__PIMS_SIP_API_BASE_URL__ = '/api/sip';
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ connected: true }));
    await expect(getOracleSessionStatus()).resolves.toEqual({ connected: true });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('/api/sip/session');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(init.body).toBeUndefined();
    delete window.__PIMS_SIP_API_BASE_URL__;
  });

  it('reuses an already verified session and does not submit credentials again', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ connected: true }));
    await expect(ensureOracleSession({ username: 'USER', password: 'SECRET' })).resolves.toEqual({ connected: true });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toMatch(/\/session$/);
    expect(JSON.stringify((global.fetch as jest.Mock).mock.calls)).not.toContain('SECRET');
  });

  it('preserves SQL column names and native values in the response contract', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({
      columns: ['PRODUCAO', 'STATUS', 'OBS'],
      rows: [{ PRODUCAO: 125, STATUS: true, OBS: null }],
      row_count: 1,
      max_rows: 200,
      truncated: false,
    }));
    const result = await runOracleQuery({ sql: 'SELECT PRODUCAO, STATUS, OBS FROM VW_EXEMPLO' });
    expect(result.columns).toEqual(['PRODUCAO', 'STATUS', 'OBS']);
    expect(result.rows[0]).toEqual({ PRODUCAO: 125, STATUS: true, OBS: null });
  });

  it('rejects malformed query responses', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(jsonResponse({ rows: 'not-an-array', row_count: -1, max_rows: 200 }));
    await expect(runOracleQuery({ sql: 'SELECT 1 FROM DUAL' })).rejects.toMatchObject({ code: 'SIP_INVALID_RESPONSE' });
  });

  it('queues queries in order and continues after a failed request', async () => {
    let completeFirst!: (response: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => { completeFirst = resolve; });
    const fetchMock = global.fetch as jest.Mock;
    fetchMock.mockReturnValueOnce(firstResponse)
      .mockResolvedValueOnce(jsonResponse({ rows: [], row_count: 0, max_rows: 200 }));

    const first = runOracleQuery({ sql: 'SELECT 1 FROM DUAL' });
    const firstFailure = expect(first).rejects.toMatchObject({ code: 'SIP_QUERY_LIMIT' });
    const controller = new AbortController();
    const cancelled = runOracleQuery({ sql: 'SELECT 2 FROM DUAL', signal: controller.signal });
    const cancellation = expect(cancelled).rejects.toMatchObject({ code: 'SIP_REQUEST_TIMEOUT' });
    const last = runOracleQuery({ sql: 'SELECT 3 FROM DUAL' });

    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    controller.abort();
    completeFirst(jsonResponse({ detail: { code: 'SIP_QUERY_LIMIT' } }, 429));
    await firstFailure;
    await cancellation;
    await expect(last).resolves.toMatchObject({ rows: [] });
    expect(fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).sql)).toEqual([
      'SELECT 1 FROM DUAL',
      'SELECT 3 FROM DUAL',
    ]);
  });
});
