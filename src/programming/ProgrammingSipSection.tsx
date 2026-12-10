import React, { useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/css';
import { CodeEditor, type CodeEditorMonacoOptions } from '@grafana/ui';
import { ProgrammingDialog, ProgrammingExpandButton } from './ProgrammingDialog';
import { SqlConnectionForm } from '../components/SqlQuery/SqlConnectionForm';
import { SIP_DEFAULT_MAX_ROWS, SIP_HARD_MAX_ROWS, type OracleConnectParams } from '../components/SqlQuery/oracleApi';
import type { ProgrammingSipConfig } from './ProgrammingTypes';
import type { ProgrammingSipRuntime } from './useProgrammingSip';
import { useProgrammingMonacoTheme } from './useProgrammingMonacoTheme';

const DEFAULT_CONFIG: ProgrammingSipConfig = {
  enabled: false,
  sql: '',
  maxRows: SIP_DEFAULT_MAX_ROWS,
  params: {},
  refreshMode: 'display',
  refreshIntervalMs: 60_000,
};

const sqlOptions: CodeEditorMonacoOptions = {
  folding: true,
  lineNumbersMinChars: 3,
  renderLineHighlight: 'line',
  scrollBeyondLastLine: false,
  overviewRulerLanes: 0,
  fontFamily: 'Consolas, Monaco, monospace',
};

const EXAMPLES = `// Somente PIMS\nconst valor = window.pimsVision.piPointsByName["SINUSOID"]?.value;\n\n// Somente SIP\nconst linhas = window.pimsVision.sip?.rows ?? [];\n\n// PIMS e SIP juntos\nconst producao = window.pimsVision.sip?.rows?.[0]?.PRODUCAO;\nconst temperatura = window.pimsVision.piPointsByName["MOTOR_TEMP"]?.value;\n\n// Atualização com função renderizar\nwindow.addEventListener("pims-vision-update", renderizar);\n\n// A função global atualizar/updatePanel é detectada automaticamente.\n// Nesse caso, não registre um listener extra para a mesma função.`;

export function ProgrammingSipSection({
  value,
  onChange,
  runtime,
  visualizationTheme,
}: {
  value?: ProgrammingSipConfig;
  onChange: (next: ProgrammingSipConfig) => void;
  runtime: ProgrammingSipRuntime;
  visualizationTheme?: 'dark' | 'light';
}) {
  const config = value ?? DEFAULT_CONFIG;
  const [expanded, setExpanded] = useState(false);
  const [sqlExpanded, setSqlExpanded] = useState(false);
  const [paramsText, setParamsText] = useState(() => JSON.stringify(config.params ?? {}, null, 2));
  const [paramsError, setParamsError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const onEditorDidMount = useProgrammingMonacoTheme(visualizationTheme);
  const canChangeQuery = runtime.connectionStatus === 'connected';

  useEffect(() => {
    setParamsText(JSON.stringify(config.params ?? {}, null, 2));
    setParamsError('');
  }, [config.params]);

  const statusLabel = useMemo(() => {
    const labels: Record<string, string> = {
      checking: 'Verificando sessão…',
      disconnected: 'Desconectado',
      connecting: 'Conectando…',
      connected: 'Conectado',
      unavailable: 'Serviço indisponível',
    };
    return labels[runtime.connectionStatus] ?? 'Desconectado';
  }, [runtime.connectionStatus]);

  const update = (patch: Partial<ProgrammingSipConfig>) => {
    if (canChangeQuery) {
      onChange({ ...DEFAULT_CONFIG, ...config, ...patch });
    }
  };
  const setEnabled = (enabled: boolean) => {
    if (!enabled && !canChangeQuery) {return;}
    onChange({ ...DEFAULT_CONFIG, ...config, enabled });
    setExpanded(enabled);
    if (!enabled) {runtime.clear();}
  };

  const connect = async (credentials: OracleConnectParams) => {
    await runtime.connect(credentials);
  };

  const copyExamples = async () => {
    try {
      await navigator.clipboard.writeText(EXAMPLES);
      setCopyMessage('Exemplos copiados.');
    } catch {
      setCopyMessage('Não foi possível copiar neste navegador.');
    }
  };

  return (
    <section className={styles.section} aria-label="Dados do SIP" data-testid="programming-sip-section">
      <div className={styles.toggleRow}>
        <label className={styles.toggleLabel}>
          <input
            type="checkbox"
            role="switch"
            checked={config.enabled}
            disabled={config.enabled && !canChangeQuery}
            onChange={(event) => setEnabled(event.target.checked)}
            data-testid="programming-sip-enabled"
          />
          <span>Usar dados do SIP</span>
        </label>
        {config.enabled && <span className={styles.connectionStatus} data-testid="programming-sip-connection-status">{statusLabel}</span>}
      </div>

      {config.enabled && (
        <details className={styles.details} open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary>Consulta SQL e prévia</summary>
          <div className={styles.body}>
          {runtime.connectionStatus === 'connected' ? (
            <div className={styles.connectedNote} role="status">Sessão SIP verificada pelo serviço.</div>
          ) : runtime.connectionStatus === 'checking' || runtime.connectionStatus === 'connecting' ? (
            <div className={styles.connectedNote} role="status">{statusLabel}</div>
          ) : (
            <>
              <div className={styles.connectedNote}>Conecte-se com seu usuário SIP para alterar ou executar a consulta.</div>
              <SqlConnectionForm onConnect={connect} isConnecting={false} error={runtime.data.message} compact />
            </>
          )}

          <label className={styles.fieldLabel} htmlFor="programming-sip-sql">Consulta SQL</label>
          <div className={styles.editorHeader}>
            <span>SQL</span>
            {canChangeQuery && <ProgrammingExpandButton label="Expandir editor SQL" onClick={() => setSqlExpanded(true)} />}
          </div>
          <div className={styles.sqlEditor} data-testid="programming-sip-sql-editor">
            <CodeEditor
              language="sql"
              value={config.sql}
              height={142}
              showLineNumbers
              onEditorDidMount={onEditorDidMount}
              onChange={(sql) => update({ sql })}
              monacoOptions={{ ...sqlOptions, ariaLabel: 'Consulta SQL SIP', fontSize: 12, readOnly: !canChangeQuery }}
            />
          </div>

          <div className={styles.settingsRow}>
            <label>Limite de registros
              <input
                aria-label="Limite de registros SIP"
                type="number"
                min={1}
                max={SIP_HARD_MAX_ROWS}
                value={config.maxRows ?? SIP_DEFAULT_MAX_ROWS}
                disabled={!canChangeQuery}
                onChange={(event) => update({ maxRows: Math.max(1, Math.min(SIP_HARD_MAX_ROWS, Number(event.target.value) || 1)) })}
              />
            </label>
            <label>Atualização
              <select aria-label="Atualização dos dados SIP" disabled={!canChangeQuery} value={config.refreshMode ?? 'manual'} onChange={(event) => update({ refreshMode: event.target.value as ProgrammingSipConfig['refreshMode'] })}>
                <option value="manual">Somente manual</option>
                <option value="display">Acompanhar display</option>
                <option value="interval">Intervalo</option>
              </select>
            </label>
            {config.refreshMode === 'interval' && (
              <label>Intervalo (segundos)
                <input
                  aria-label="Intervalo de atualização SIP em segundos"
                  type="number"
                  min={30}
                  max={3600}
                  value={Math.round((config.refreshIntervalMs ?? 60_000) / 1000)}
                  disabled={!canChangeQuery}
                  onChange={(event) => update({ refreshIntervalMs: Math.max(30, Math.min(3600, Number(event.target.value) || 30)) * 1000 })}
                />
              </label>
            )}
          </div>

          <details className={styles.parameters}>
            <summary>Parâmetros SQL vinculados</summary>
            <CodeEditor
              language="json"
              value={paramsText}
              height={76}
              showLineNumbers
              onEditorDidMount={onEditorDidMount}
              onChange={(text) => {
                setParamsText(text);
                try {
                  const parsed: unknown = JSON.parse(text || '{}');
                  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {throw new Error('Use um objeto JSON.');}
                  setParamsError('');
                  update({ params: parsed as Record<string, unknown> });
                } catch {
                  setParamsError('Informe parâmetros em formato de objeto JSON.');
                }
              }}
              monacoOptions={{ ...sqlOptions, ariaLabel: 'Parâmetros SQL em JSON', fontSize: 12, readOnly: !canChangeQuery }}
            />
            <span>Datas do display são vinculadas automaticamente a :data_inicio/:data_fim ou :start_date/:end_date.</span>
            {paramsError && <span className={styles.error} role="alert">{paramsError}</span>}
          </details>

          <div className={styles.queryActions}>
            <button
              type="button"
              className={styles.runButton}
              onClick={() => void runtime.refresh()}
              disabled={runtime.connectionStatus !== 'connected' || runtime.isExecuting || !config.sql.trim() || !!paramsError}
              data-testid="programming-sip-run"
            >
              {runtime.isExecuting ? 'Executando…' : 'Executar consulta'}
            </button>
            <span className={styles.resultMeta} role="status">
              {runtime.data.status === 'success' ? `${runtime.data.rowCount} registros${runtime.data.truncated ? ' · resultado limitado' : ''}` : ''}
            </span>
          </div>

          {(runtime.data.message || runtime.data.status === 'expired') && <div className={styles.error} role="alert">{runtime.data.message ?? 'Sessão expirada. Conecte-se novamente.'}</div>}
          {runtime.data.stale && <div className={styles.stale} role="status">Exibindo o último resultado válido, que pode estar desatualizado.</div>}
          <details className={styles.results} open>
            <summary>Prévia dos resultados</summary>
            {runtime.isExecuting ? <div role="status">Consultando…</div>
              : runtime.data.status !== 'success' ? <div className={styles.empty}>Execute a consulta para visualizar os resultados.</div>
                : runtime.data.rows.length === 0 ? <div className={styles.empty}>A consulta não retornou registros.</div>
                  : <div className={styles.tableWrap}><table>
                    <thead><tr>{runtime.data.columns.map((column, index) => <th key={`${column}-${index}`}>{column}</th>)}</tr></thead>
                    <tbody>{runtime.data.rows.slice(0, 20).map((row, index) => <tr key={index}>{runtime.data.columns.map((column, columnIndex) => <td key={`${column}-${columnIndex}`}>{formatValue(row[column])}</td>)}</tr>)}</tbody>
                  </table></div>}
          </details>
          {runtime.data.truncated && <div className={styles.stale} role="status">A resposta foi limitada pelo serviço SIP.</div>}
          <details className={styles.examples}>
            <summary>Exemplos de acesso no JavaScript</summary>
            <pre>{EXAMPLES}</pre>
            <button type="button" onClick={() => void copyExamples()}>Copiar exemplos</button>
            {copyMessage && <span role="status">{copyMessage}</span>}
          </details>
          </div>
        </details>
      )}

      {sqlExpanded && (
        <ProgrammingDialog title="Consulta SQL SIP" code visualizationTheme={visualizationTheme} onDismiss={() => setSqlExpanded(false)}>
          <div className={styles.expandedSql}>
            <CodeEditor
              language="sql"
              value={config.sql}
              height="min(63dvh, 635px)"
              showLineNumbers
              onEditorDidMount={(editor, monaco) => {
                onEditorDidMount(editor, monaco);
                editor.focus();
              }}
              onChange={(sql) => update({ sql })}
              monacoOptions={{ ...sqlOptions, ariaLabel: 'Consulta SQL SIP expandida', fontSize: 14, readOnly: !canChangeQuery }}
            />
          </div>
          <div className={styles.modalActions}>
            <button type="button" onClick={() => setSqlExpanded(false)}>Concluir edição</button>
          </div>
        </ProgrammingDialog>
      )}
    </section>
  );
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {return '—';}
  if (typeof value === 'object') {return JSON.stringify(value);}
  return String(value);
}

const styles = {
  section: css({ display: 'flex', flexDirection: 'column', gap: 7, padding: '8px 9px', border: '1px solid var(--border-color, #2b394a)', borderRadius: 7, background: 'var(--surface-secondary, #111923)', color: 'var(--text-primary, #f1f2f5)' }),
  toggleRow: css({ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 28, gap: 10 }),
  toggleLabel: css({ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 650, cursor: 'pointer', '& input': { accentColor: 'var(--accent)' } }),
  connectionStatus: css({ color: 'var(--text-secondary, #aeb3bf)', fontSize: 11 }),
  details: css({ '& > summary': { cursor: 'pointer', padding: '3px 0', color: 'var(--text-secondary, #aeb3bf)', fontSize: 11, fontWeight: 600 } }),
  body: css({ display: 'flex', flexDirection: 'column', gap: 7, paddingTop: 7, borderTop: '1px solid var(--border-color, #2b394a)' }),
  connectedNote: css({ color: 'var(--text-secondary, #aeb3bf)', fontSize: 11 }),
  fieldLabel: css({ color: 'var(--text-secondary, #aeb3bf)', fontSize: 11, fontWeight: 600 }),
  editorHeader: css({ display: 'flex', justifyContent: 'space-between', alignItems: 'center', minHeight: 26, padding: '2px 6px', fontSize: 11, fontWeight: 600, background: 'var(--panel-header-bg)', border: '1px solid var(--border-color)', borderRadius: '5px 5px 0 0' }),
  sqlEditor: css({ minHeight: 0, overflow: 'hidden', border: '1px solid var(--border-color, #2b394a)', borderTop: 0, borderRadius: '0 0 5px 5px' }),
  settingsRow: css({ display: 'flex', alignItems: 'end', flexWrap: 'wrap', gap: 8, '& label': { display: 'flex', flexDirection: 'column', gap: 3, color: 'var(--text-secondary, #aeb3bf)', fontSize: 10 }, '& input, & select': { boxSizing: 'border-box', minHeight: 28, maxWidth: 140, border: '1px solid var(--border-color, #2b394a)', borderRadius: 4, color: 'var(--text-primary, #f1f2f5)', background: 'var(--surface-primary, #111923)', padding: '3px 6px' } }),
  parameters: css({ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 10, color: 'var(--text-secondary, #aeb3bf)', '& summary': { cursor: 'pointer' } }),
  queryActions: css({ display: 'flex', alignItems: 'center', gap: 8 }),
  runButton: css({ padding: '6px 11px', border: 0, borderRadius: 5, background: 'var(--accent)', color: 'var(--accent-contrast)', fontSize: 11, fontWeight: 600, cursor: 'pointer', '&:hover:not(:disabled)': { background: 'var(--accent-hover)' }, '&:disabled': { opacity: 0.55, cursor: 'not-allowed' } }),
  resultMeta: css({ color: 'var(--text-secondary, #aeb3bf)', fontSize: 10 }),
  results: css({ fontSize: 11, '& summary': { cursor: 'pointer', fontWeight: 600, padding: '3px 0' } }),
  tableWrap: css({ maxHeight: 170, overflow: 'auto', border: '1px solid var(--border-color, #2b394a)', borderRadius: 4, '& table': { width: '100%', borderCollapse: 'collapse', fontSize: 10 }, '& th, & td': { padding: '4px 6px', textAlign: 'left', borderBottom: '1px solid var(--border-color, #2b394a)', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, '& th': { position: 'sticky', top: 0, background: 'var(--surface-secondary, #111923)', color: 'var(--text-secondary, #aeb3bf)' } }),
  empty: css({ color: 'var(--text-secondary, #aeb3bf)', fontSize: 10, padding: '3px 0' }),
  error: css({ color: 'var(--danger)', fontSize: 11, overflowWrap: 'anywhere' }),
  stale: css({ color: 'var(--warning)', fontSize: 11 }),
  examples: css({ fontSize: 10, '& summary': { cursor: 'pointer' }, '& pre': { maxHeight: 150, overflow: 'auto', whiteSpace: 'pre-wrap', padding: 7, borderRadius: 4, background: 'var(--surface-primary, #111923)', font: '10px/1.5 monospace' }, '& button': { minHeight: 26, padding: '3px 8px', color: 'var(--text-primary, #f1f2f5)', background: 'var(--button-bg, #172332)', border: '1px solid var(--border-color, #2b394a)', borderRadius: 4, cursor: 'pointer' } }),
  expandedSql: css({ height: 'min(63dvh, 635px)', overflow: 'hidden', border: '1px solid var(--border-color, #2b394a)', borderRadius: 6 }),
  modalActions: css({ display: 'flex', justifyContent: 'flex-end', paddingTop: 10, '& button': { padding: '7px 12px', border: '1px solid var(--accent)', borderRadius: 5, color: 'var(--accent-contrast)', background: 'var(--accent)', cursor: 'pointer', '&:hover': { background: 'var(--accent-hover)' } } }),
};
