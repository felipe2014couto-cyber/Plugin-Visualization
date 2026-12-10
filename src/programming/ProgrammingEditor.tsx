import React, { useRef, useState } from 'react';
import { CodeEditor, type CodeEditorMonacoOptions } from '@grafana/ui';
import { ProgrammingDialog, ProgrammingExpandButton } from './ProgrammingDialog';
import { css } from '@emotion/css';
import type { ProgrammingDocument } from './ProgrammingTypes';
import { DEFAULT_BUSINESS_CHART_FUNCTION } from './businessChartsData';
import { ProgrammingSipSection } from './ProgrammingSipSection';
import type { ProgrammingSipRuntime } from './useProgrammingSip';
import { useProgrammingMonacoTheme } from './useProgrammingMonacoTheme';

interface ProgrammingEditorProps {
  document: ProgrammingDocument;
  onChange: (document: ProgrammingDocument) => void;
  onApply: () => void;
  onAddToDisplay?: () => void;
  sipRuntime: ProgrammingSipRuntime;
  visualizationTheme?: 'dark' | 'light';
}

export function ProgrammingEditor({ document, onChange, onApply, onAddToDisplay, sipRuntime, visualizationTheme }: ProgrammingEditorProps) {
  const update = (field: keyof Pick<ProgrammingDocument, 'html' | 'css' | 'javascript'>, value: string) => {
    onChange({ ...document, [field]: value });
  };

  return (
    <div className={styles.editor}>
      <label className={styles.backgroundOption}>
        <input
          type="checkbox"
          role="switch"
          checked={document.transparentBackground === true}
          onChange={(event) => onChange({ ...document, transparentBackground: event.target.checked })}
        />
        Fundo transparente
      </label>
      <ProgrammingSipSection
        value={document.sip}
        onChange={(sip) => onChange({ ...document, sip })}
        runtime={sipRuntime}
        visualizationTheme={visualizationTheme}
      />
      {document.mode === 'business-charts' ? (
        <CodeField label="Função do gráfico" editorLanguage="javascript" value={document.chartFunction ?? DEFAULT_BUSINESS_CHART_FUNCTION}
          onChange={(chartFunction) => onChange({ ...document, chartFunction })} testId="programming-chart-editor" visualizationTheme={visualizationTheme} />
      ) : (
        <>
          <CodeField label="CSS" value={document.css} onChange={(value) => update('css', value)} testId="programming-css-editor" visualizationTheme={visualizationTheme} />
          <CodeField label="HTML" value={document.html} onChange={(value) => update('html', value)} testId="programming-html-editor" visualizationTheme={visualizationTheme} />
          <CodeField label="JavaScript" value={document.javascript} onChange={(value) => update('javascript', value)} testId="programming-javascript-editor" visualizationTheme={visualizationTheme} />
        </>
      )}
      <div className={styles.actions}>
        <button type="button" className={styles.applyButton} data-testid="programming-apply" onClick={onApply}>Aplicar</button>
        {onAddToDisplay && <button type="button" className={styles.addButton} data-testid="programming-add-to-display" onClick={onAddToDisplay}>Adicionar ao Data</button>}
      </div>
    </div>
  );
}

const editorOptions: CodeEditorMonacoOptions = {
  folding: false,
  lineNumbersMinChars: 3,
  renderLineHighlight: 'none',
  scrollBeyondLastLine: false,
  overviewRulerLanes: 0,
  fontFamily: 'Consolas, Monaco, monospace',
};

function CodeField({ label, value, onChange, testId, visualizationTheme, editorLanguage }: { label: string; value: string; onChange: (value: string) => void; testId: string; visualizationTheme?: 'dark' | 'light'; editorLanguage?: string }) {
  const [expandedDraft, setExpandedDraft] = useState<string | null>(null);
  const update = useRef(onChange);
  update.current = onChange;
  const dismiss = () => setExpandedDraft(null);
  const language = editorLanguage ?? label.toLowerCase();
  const onEditorDidMount = useProgrammingMonacoTheme(visualizationTheme);

  return (
    <section className={styles.field} aria-label={label}>
      <div className={styles.fieldHeader}>
        <span className={styles.fieldLabel}><span aria-hidden="true">&lt;/&gt;</span>{label}</span>
        <ProgrammingExpandButton label={`Expandir editor ${label}`} onClick={() => setExpandedDraft(value)} />
      </div>
      <div className={styles.inlineEditor} data-testid={testId}>
        <CodeEditor
          language={language}
          value={value}
          height={82}
          showLineNumbers
          onEditorDidMount={onEditorDidMount}
          onChange={(next) => update.current(next)}
          monacoOptions={{ ...editorOptions, ariaLabel: label, fontSize: 12 }}
        />
      </div>
      {expandedDraft !== null && (
        <ProgrammingDialog title={`Editor ${label}`} onDismiss={dismiss} visualizationTheme={visualizationTheme} code>
          <div className={styles.expandedEditor}>
            <CodeEditor
              language={language}
              value={expandedDraft}
              height="min(63dvh, 635px)"
              showLineNumbers
              onEditorDidMount={(editor, monaco) => {
                onEditorDidMount(editor, monaco);
                editor.focus();
              }}
              onChange={setExpandedDraft}
              monacoOptions={{ ...editorOptions, ariaLabel: `Código ${label}`, fontSize: 15 }}
            />
          </div>
          <div className={styles.modalActions}>
            <button type="button" className={styles.modalCancel} onClick={dismiss}>Cancelar</button>
            <button type="button" className={styles.modalSave} onClick={() => {
              onChange(expandedDraft);
              dismiss();
            }}>Salvar rascunho</button>
          </div>
        </ProgrammingDialog>
      )}
    </section>
  );
}

const modalAction = {
  borderRadius: 7,
  padding: '9px 16px',
  minHeight: 42,
  fontWeight: 600,
  cursor: 'pointer',
  '&:focus-visible': { outline: '2px solid var(--accent)', outlineOffset: 2 },
};

const styles = {
  editor: css({
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    padding: '0 10px 10px',
  }),
  backgroundOption: css({
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    minHeight: 24,
    color: 'var(--text-primary, #f1f2f5)',
    fontSize: 12,
    cursor: 'pointer',
    '& > input': { accentColor: 'var(--accent, #b4167e)' },
  }),
  field: css({
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    border: '1px solid var(--border-color, #2b394a)',
    borderRadius: 8,
    overflow: 'hidden',
    background: 'var(--surface-secondary, #111923)',
    color: 'var(--text-primary, #f1f2f5)',
    fontSize: 12,
    fontWeight: 600,
  }),
  fieldHeader: css({
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 32,
    padding: '3px 6px 3px 8px',
    background: 'var(--panel-header-bg)',
    borderBottom: '1px solid var(--border-color, #2b394a)',
  }),
  fieldLabel: css({
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    fontSize: 13,
    '& > span': { fontFamily: 'monospace', color: 'var(--text-secondary, #aeb3bf)' },
  }),
  inlineEditor: css({
    margin: 6,
    minWidth: 0,
    overflow: 'hidden',
    border: '1px solid var(--border-color, #2b394a)',
    borderRadius: 5,
  }),
  expandedEditor: css({
    overflow: 'hidden',
    border: '1px solid var(--border-color)',
    borderRadius: 8,
  }),
  modalActions: css({
    display: 'flex',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 16,
    paddingTop: 12,
    borderTop: '1px solid var(--border-color)',
  }),
  modalCancel: css({
    ...modalAction,
    border: '1px solid var(--border-color)',
    color: 'var(--text-primary)',
    background: 'var(--button-bg)',
    '&:hover': { background: 'var(--button-hover)' },
  }),
  modalSave: css({
    ...modalAction,
    border: '1px solid var(--accent)',
    background: 'var(--accent)',
    color: 'var(--accent-contrast)',
    '&:hover': { background: 'var(--accent-hover)' },
  }),
  applyButton: css({
    padding: '6px 14px',
    minHeight: 34,
    border: '1px solid var(--accent, #b4167e)',
    borderRadius: 4,
    color: 'var(--accent-contrast)',
    background: 'var(--accent, #b4167e)',
    cursor: 'pointer',
    fontWeight: 600,
    '&:hover': { background: 'var(--accent-hover)' },
  }),
  actions: css({ display: 'flex', flexWrap: 'nowrap', gap: 8, marginTop: 2 }),
  addButton: css({
    flex: '1 1 auto',
    minWidth: 0,
    minHeight: 34,
    padding: '6px 12px',
    border: '1px solid var(--border-color, #2b394a)',
    borderRadius: 4,
    color: 'var(--text-primary, #f1f2f5)',
    background: 'var(--button-bg, #172332)',
    cursor: 'pointer',
    fontWeight: 600,
    whiteSpace: 'nowrap',
    '&:hover': { background: 'var(--button-hover)' },
  }),
};
