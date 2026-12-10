import React, { type ReactNode, useState } from 'react';
import { css, cx } from '@emotion/css';
import { visualizationThemeDark, visualizationThemeLight } from '../display/visualizationTheme';
import { ProgrammingEditor } from './ProgrammingEditor';
import { ProgrammingPreview } from './ProgrammingPreview';
import { DEFAULT_PROGRAMMING_DOCUMENT, type ProgrammingDocument, type ProgrammingPiPointContext, type ProgrammingSipContext } from './ProgrammingTypes';
import type { ProgrammingSipRuntime } from './useProgrammingSip';

export interface ProgrammingPanelProps {
  variant?: 'full' | 'editor' | 'preview';
  document?: ProgrammingDocument;
  appliedDocument?: ProgrammingDocument;
  onDocumentChange?: (document: ProgrammingDocument) => void;
  onApply?: () => void;
  beforeEditor?: ReactNode;
  piPoints?: ProgrammingPiPointContext[];
  sipData?: ProgrammingSipContext;
  sipRuntime?: ProgrammingSipRuntime;
  historyStatus?: string;
  onAddToDisplay?: () => void;
  onNewProgramming?: () => void;
  sessionKey?: string | number;
  visualizationTheme?: 'dark' | 'light';
}

export function ProgrammingPanel({
  variant = 'full',
  document: controlledDocument,
  appliedDocument: controlledAppliedDocument,
  onDocumentChange,
  onApply: controlledOnApply,
  beforeEditor,
  piPoints,
  sipData,
  sipRuntime,
  historyStatus,
  onAddToDisplay,
  onNewProgramming,
  sessionKey,
  visualizationTheme,
}: ProgrammingPanelProps) {
  const [internalDraft, setInternalDraft] = useState<ProgrammingDocument>(DEFAULT_PROGRAMMING_DOCUMENT);
  const [internalApplied, setInternalApplied] = useState<ProgrammingDocument>(DEFAULT_PROGRAMMING_DOCUMENT);
  const draft = controlledDocument ?? internalDraft;
  const applied = controlledAppliedDocument ?? internalApplied;
  const setDraft = onDocumentChange ?? setInternalDraft;
  const apply = controlledOnApply ?? (() => setInternalApplied(draft));

  const editor = (
    <div className={styles.editorBody}>
      {beforeEditor}
      <ProgrammingEditor key={sessionKey} document={draft} onChange={setDraft} onApply={apply} onAddToDisplay={onAddToDisplay} sipRuntime={sipRuntime ?? NOOP_SIP_RUNTIME} visualizationTheme={visualizationTheme} />
    </div>
  );
  const preview = (
    <div className={styles.previewSection}>
      <ProgrammingPreview document={applied} piPoints={piPoints} sip={applied.sip?.enabled ? sipData : undefined} status={historyStatus} visualizationTheme={visualizationTheme} />
    </div>
  );

  return (
    <section
      className={cx(styles.panel, variant !== 'preview' && styles.menu, visualizationTheme === 'light' && visualizationThemeLight, visualizationTheme === 'dark' && visualizationThemeDark)}
      data-testid="programming-panel"
      aria-label="Programming"
    >
      {variant !== 'preview' && (
        <header className={styles.header}>
          <h2><span className={styles.codeMark} aria-hidden="true">&lt;/&gt;</span>Programming</h2>
          <div className={styles.headerActions}>
            <select
              aria-label="Tipo de Programming"
              className={styles.modeSelect}
              value={draft.mode ?? 'html-graphics'}
              onChange={(event) => setDraft({
                ...draft,
                mode: event.currentTarget.value === 'business-charts' ? 'business-charts' : 'html-graphics',
              })}
            >
              <option value="html-graphics">HTML Graphics</option>
              <option value="business-charts">Business Charts</option>
            </select>
            {onNewProgramming && <button type="button" className={styles.newButton} onClick={onNewProgramming} data-testid="programming-new">+ Novo</button>}
          </div>
        </header>
      )}
      {(variant === 'full' || variant === 'editor') && editor}
      {(variant === 'full' || variant === 'preview') && preview}
    </section>
  );
}

const NOOP_SIP_RUNTIME: ProgrammingSipRuntime = {
  connectionStatus: 'disabled',
  data: { enabled: false, status: 'disabled', columns: [], rows: [], rowCount: 0, truncated: false },
  queryKey: 'disabled',
  isExecuting: false,
  connect: async () => false,
  refresh: async () => false,
  clear: () => undefined,
};

const styles = {
  modeSelect: css({
    width: 132,
    maxWidth: '100%',
    minWidth: 0,
    minHeight: 30,
    border: '1px solid var(--border-color, #2b394a)',
    borderRadius: 6,
    background: 'var(--button-bg)',
    color: 'var(--text-primary, #f1f2f5)',
    padding: '4px 6px',
    fontSize: 12,
    '&:hover': { background: 'var(--button-hover)' },
  }),
  panel: css({
    display: 'flex',
    flex: 1,
    minHeight: 0,
    flexDirection: 'column',
    overflow: 'hidden',
    color: 'var(--text-primary, #f1f2f5)',
    background: 'var(--panel-bg, #111923)',
  }),
  menu: css({
    minWidth: 0,
    border: '1px solid var(--border-color)',
    borderRadius: 10,
    overflow: 'hidden',
    '& :is(button, select, input[type="checkbox"], summary):focus-visible': {
      outline: '2px solid var(--accent)',
      outlineOffset: 1,
    },
  }),
  editorBody: css({
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    minHeight: 0,
    overflowY: 'auto',
  }),
  header: css({
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    padding: '10px 12px',
    background: 'var(--panel-header-bg)',
    borderBottom: '1px solid var(--border-color, #2b394a)',
    h2: { display: 'flex', alignItems: 'center', gap: 7, margin: 0, fontSize: 16, fontWeight: 700 },
  }),
  headerActions: css({ display: 'flex', alignItems: 'center', gap: 8, maxWidth: '100%', minWidth: 0 }),
  newButton: css({
    flexShrink: 0,
    minHeight: 30,
    padding: '4px 9px',
    border: '1px solid var(--border-color)',
    borderRadius: 6,
    color: 'var(--text-primary)',
    background: 'var(--button-bg)',
    fontSize: 12,
    cursor: 'pointer',
    '&:hover': { background: 'var(--button-hover)' },
  }),
  codeMark: css({
    color: 'var(--accent, #b4167e)',
    font: '700 13px monospace',
    padding: '4px 6px',
    borderRadius: 5,
    background: 'var(--selection-bg)',
  }),
  previewSection: css({
    display: 'flex',
    flex: '1 1 260px',
    minHeight: 220,
    flexDirection: 'column',
    gap: 6,
    padding: '0 10px 10px',
    h3: { margin: 0, color: 'var(--text-secondary, #aeb3bf)', fontSize: 12 },
  }),
};
