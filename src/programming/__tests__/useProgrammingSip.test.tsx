import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ensureOracleSession, getOracleSessionStatus, OracleApiError, runOracleQuery } from '../../components/SqlQuery/oracleApi';
import { cacheProgrammingSipResult, getCachedProgrammingSipResult, parametersWithDisplayRange, programmingSipQueryKey, useProgrammingSip } from '../useProgrammingSip';

jest.mock('../../components/SqlQuery/oracleApi', () => ({
  OracleApiError: class OracleApiError extends Error {
    constructor(message: string, public code: string) { super(message); }
  },
  ensureOracleSession: jest.fn(),
  getOracleSessionStatus: jest.fn(),
  runOracleQuery: jest.fn(),
}));

function Probe({ enabled = true }: { enabled?: boolean }) {
  const runtime = useProgrammingSip({ enabled, sql: 'SELECT PRODUCAO FROM VW_PRODUCAO', maxRows: 20, params: {}, refreshMode: 'manual' });
  return <div>
    <span data-testid="connection">{runtime.connectionStatus}</span>
    <span data-testid="result">{runtime.data.status}:{runtime.data.rowCount}:{String(runtime.data.rows[0]?.PRODUCAO)}</span>
    <button type="button" onClick={() => void runtime.refresh()}>refresh</button>
  </div>;
}

const autoConfig = { enabled: true, sql: 'SELECT 1 FROM DUAL', maxRows: 1, params: {}, refreshMode: 'display' as const };
function AutoProbe({ refreshKey }: { refreshKey: string }) {
  const runtime = useProgrammingSip(autoConfig, { automatic: true, refreshKey });
  return <span data-testid="auto-status">{runtime.data.status}</span>;
}

function SessionSwitchProbe() {
  const [sessionKey, setSessionKey] = React.useState(0);
  const runtime = useProgrammingSip({ enabled: true, sql: 'SELECT PRODUCAO FROM VW_PRODUCAO', maxRows: 20, params: {} }, { sessionKey });
  return <div>
    <span data-testid="session-switch-status">{runtime.connectionStatus}</span>
    <span data-testid="session-switch-result">{runtime.data.status}:{runtime.data.rowCount}</span>
    <button type="button" onClick={() => void runtime.refresh()}>refresh current</button>
    <button type="button" onClick={() => setSessionKey((current) => current + 1)}>switch Programming</button>
  </div>;
}

describe('useProgrammingSip', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getOracleSessionStatus as jest.Mock).mockResolvedValue({ connected: true });
  });

  it('verifica a sessão, mas não executa a SQL enquanto o refresh manual não for acionado', async () => {
    (runOracleQuery as jest.Mock).mockResolvedValue({
      columns: ['PRODUCAO'],
      rows: [{ PRODUCAO: 125 }],
      row_count: 1,
      max_rows: 20,
      truncated: false,
    });
    render(<Probe />);

    await waitFor(() => expect(screen.getByTestId('connection')).toHaveTextContent('connected'));
    expect(runOracleQuery).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('success:1:125'));
    expect(runOracleQuery).toHaveBeenCalledTimes(1);
  });

  it('desativar SIP não muda o estado de consultas PIMS externas ao hook', () => {
    render(<Probe enabled={false} />);
    expect(screen.getByTestId('connection')).toHaveTextContent('disabled');
    expect(getOracleSessionStatus).not.toHaveBeenCalled();
    expect(runOracleQuery).not.toHaveBeenCalled();
  });

  it('mostra sessão expirada em vez de presumir conexão a partir do estado local', async () => {
    const expired = new OracleApiError('Sessão expirada', 'SIP_SESSION_EXPIRED');
    (getOracleSessionStatus as jest.Mock).mockRejectedValue(expired);
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('connection')).toHaveTextContent('disconnected'));
    expect(runOracleQuery).not.toHaveBeenCalled();
  });

  it('mantém o último resultado tipado e o identifica como desatualizado após timeout', async () => {
    (runOracleQuery as jest.Mock)
      .mockResolvedValueOnce({ columns: ['PRODUCAO', 'STATUS', 'OBS'], rows: [{ PRODUCAO: 125, STATUS: true, OBS: null }], row_count: 1, max_rows: 20, truncated: true })
      .mockRejectedValueOnce(new OracleApiError('Consulta excedeu o tempo', 'SIP_QUERY_TIMEOUT'));
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('connection')).toHaveTextContent('connected'));
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('success:1:125'));
    fireEvent.click(screen.getByRole('button', { name: 'refresh' }));
    await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('error:1:125'));
  });

  it('vincula intervalo temporal como parâmetro e mantém a SQL intacta', () => {
    const sql = 'SELECT * FROM VW_PRODUCAO WHERE DATA >= :data_inicio AND DATA <= :data_fim AND AREA = :area';
    const params = parametersWithDisplayRange(sql, { area: 'A1' }, { from: Date.UTC(2026, 0, 1), to: Date.UTC(2026, 0, 2) });
    expect(sql).toContain(':data_inicio');
    expect(params).toEqual({
      area: 'A1',
      data_inicio: '2026-01-01T00:00:00.000Z',
      data_fim: '2026-01-02T00:00:00.000Z',
    });
  });

  it('não interpreta texto literal nem comentário SQL como parâmetro', () => {
    const sql = "SELECT ':data_inicio' AS TEXTO FROM DUAL -- :data_fim\nWHERE DATA >= :start_date";
    expect(parametersWithDisplayRange(sql, {}, { from: 0, to: 1 })).toEqual({ start_date: '1970-01-01T00:00:00.000Z' });
  });

  it('atualiza uma vez ao abrir e acompanha a atualização do display', async () => {
    (runOracleQuery as jest.Mock).mockResolvedValue({ columns: [], rows: [], row_count: 0, max_rows: 1 });
    const { rerender } = render(<AutoProbe refreshKey="one" />);
    await waitFor(() => expect(runOracleQuery).toHaveBeenCalledTimes(1));
    rerender(<AutoProbe refreshKey="two" />);
    await waitFor(() => expect(runOracleQuery).toHaveBeenCalledTimes(2));
  });

  it('descarta resultado SIP atrasado ao trocar de Programming e mantém a sessão autenticada', async () => {
    let resolveQuery!: (result: { columns: string[]; rows: Array<Record<string, unknown>>; row_count: number; max_rows: number }) => void;
    (runOracleQuery as jest.Mock).mockImplementation(() => new Promise((resolve) => { resolveQuery = resolve; }));
    render(<SessionSwitchProbe />);

    await waitFor(() => expect(screen.getByTestId('session-switch-status')).toHaveTextContent('connected'));
    fireEvent.click(screen.getByRole('button', { name: 'refresh current' }));
    await waitFor(() => expect(runOracleQuery).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'switch Programming' }));
    await waitFor(() => expect(getOracleSessionStatus).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByTestId('session-switch-status')).toHaveTextContent('connected'));
    resolveQuery({ columns: ['PRODUCAO'], rows: [{ PRODUCAO: 999 }], row_count: 1, max_rows: 20 });

    await waitFor(() => expect(screen.getByTestId('session-switch-result')).toHaveTextContent('connected:0'));
    expect(screen.getByTestId('session-switch-result')).not.toHaveTextContent('999');
    expect(ensureOracleSession).not.toHaveBeenCalled();
  });

  it('mantém resultados apenas em memória e invalida o cache quando muda o período vinculado', () => {
    const config = { enabled: true, sql: 'SELECT * FROM T WHERE D >= :data_inicio AND D <= :data_fim' };
    const range = { from: 10, to: 20 };
    const data = { enabled: true, status: 'success' as const, columns: ['VALOR'], rows: [{ VALOR: 2 }], rowCount: 1, truncated: false };
    cacheProgrammingSipResult('runtime-only-element', config, programmingSipQueryKey(config, range), data, range);
    expect(getCachedProgrammingSipResult('runtime-only-element', config, range)).toEqual(data);
    expect(getCachedProgrammingSipResult('runtime-only-element', config, { from: 20, to: 30 })).toBeUndefined();
  });
});
