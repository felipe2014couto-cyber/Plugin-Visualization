import React, { type ReactNode } from 'react';
import { css, cx } from '@emotion/css';
import { Modal } from '@grafana/ui';
import { visualizationThemeDark, visualizationThemeLight } from '../display/visualizationTheme';

export function ProgrammingExpandButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className={expandButton} aria-label={label} title={label} onClick={onClick}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <path d="M9 3h4v4M13 3 9 7M7 13H3V9m0 4 4-4" />
      </svg>
    </button>
  );
}

export function ProgrammingDialog({ title, onDismiss, children, className, code = false, visualizationTheme }: {
  title: string;
  onDismiss: () => void;
  children: ReactNode;
  className?: string;
  code?: boolean;
  visualizationTheme?: 'dark' | 'light';
}) {
  const themeClass = visualizationTheme === 'light' ? visualizationThemeLight : visualizationTheme === 'dark' ? visualizationThemeDark : undefined;
  return (
    <Modal title={title} isOpen onDismiss={onDismiss} onClickBackdrop={onDismiss}
      className={cx(dialog, code && codeDialog, themeClass, className)} contentClassName={dialogContent}>
      {children}
    </Modal>
  );
}

const expandButton = css({
  display: 'inline-grid',
  placeItems: 'center',
  flex: '0 0 26px',
  width: 26,
  height: 26,
  padding: 0,
  border: '1px solid var(--border-color, #2b394a)',
  borderRadius: 5,
  color: 'var(--text-primary, inherit)',
  background: 'var(--button-bg, transparent)',
  cursor: 'pointer',
  '&:hover': { background: 'var(--button-hover, transparent)' },
  '&:focus-visible': { outline: '2px solid var(--accent, #b4167e)', outlineOffset: 1 },
});

const dialog = css({
  width: 'min(960px, calc(100vw - 28px)) !important',
  maxWidth: 'calc(100vw - 28px) !important',
  boxSizing: 'border-box',
  top: '4vh !important',
  maxHeight: '92dvh !important',
  borderRadius: '14px !important',
  overflow: 'hidden',
  background: 'var(--panel-bg) !important',
  color: 'var(--text-primary) !important',
  border: '1px solid var(--border-color)',
  boxShadow: 'var(--shadow)',
  '& > div:first-child': {
    margin: '0 16px',
    padding: '12px 0',
    minHeight: 52,
    borderBottom: '1px solid var(--border-color)',
    color: 'var(--text-primary)',
    '& button': { color: 'var(--text-secondary)' },
  },
  '& h2': {
    display: 'flex',
    alignItems: 'center',
    fontSize: 'clamp(18px, 2.2vw, 32px)',
    fontWeight: 700,
    margin: 0,
  },
});

const codeDialog = css({
  '@media (min-width: 1100px)': {
    width: 'min(960px, calc(100vw - 360px)) !important',
    right: 'clamp(18px, 3vw, 42px) !important',
    left: 'auto !important',
  },
  '& h2::before': {
    content: '""',
    display: 'inline-block',
    width: '1.45em',
    height: '1.3em',
    flexShrink: 0,
    marginRight: 12,
    borderRadius: 6,
    backgroundColor: 'var(--selection-bg)',
    backgroundImage: 'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%23b4167e%27 stroke-width=%272%27%3E%3Cpath d=%27M8 6l-6 6 6 6m8-12 6 6-6 6m-2-15-4 18%27/%3E%3C/svg%3E")',
    backgroundPosition: 'center',
    backgroundRepeat: 'no-repeat',
    backgroundSize: '67%',
  },
});

const dialogContent = css({
  minHeight: 0,
  overflow: 'auto',
  width: '100%',
  background: 'var(--panel-bg)',
  color: 'var(--text-primary)',
  boxSizing: 'border-box',
  padding: '12px 16px 16px !important',
});
