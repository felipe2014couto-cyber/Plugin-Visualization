import React, { type ReactNode, useState } from 'react';
import { css } from '@emotion/css';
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
      <ProgrammingPreview document={applied} piPoints={piPoints} sip={applied.sip?.enabled ? sipData : undefined} status={historyStatus} />
    </div>
  );

  return (
    <section className={styles.panel} data-testid="programming-panel" aria-label="Programming">
      {variant !== 'preview' && (
        <header className={styles.header}>
          <h2><span className={styles.codeMark} aria-hidden="true">&lt;/&gt;</span>Programming</h2>
          <div className={styles.headerActions}>
            <span>HTML Graphics</span>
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
  panel: css({
    display: 'flex',
    flex: 1,
    minHeight: 0,
    flexDirection: 'column',
    overflow: 'hidden',
    color: 'var(--text-primary, #f1f2f5)',
    background: 'var(--panel-bg, #111923)',
  }),
  editorBody: css({
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    minHeight: 0,
    overflowY: 'auto',
  }),
  header: css({
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    padding: '12px 14px 8px',
    borderBottom: '1px solid var(--border-color, #2b394a)',
    h2: { display: 'flex', alignItems: 'center', gap: 7, margin: 0, fontSize: 16, fontWeight: 700 },
  }),
  headerActions: css({ display: 'flex', alignItems: 'center', gap: 9, '& > span': { color: 'var(--text-secondary, #aeb3bf)', fontSize: 11 } }),
  newButton: css({ border: '1px solid var(--border-color, #2b394a)', borderRadius: 4, padding: '4px 8px', color: 'var(--text-secondary, #aeb3bf)', background: 'transparent', fontSize: 11, cursor: 'pointer', '&:hover': { color: 'var(--text-primary, #f1f2f5)', borderColor: 'var(--text-secondary, #aeb3bf)' }, '&:focus-visible': { outline: '2px solid var(--accent, #b4167e)', outlineOffset: 2 } }),
  codeMark: css({
    color: 'var(--accent, #b4167e)',
    font: '700 13px monospace',
    padding: '4px 6px',
    borderRadius: 5,
    background: 'rgba(180, 22, 126, 0.12)',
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
