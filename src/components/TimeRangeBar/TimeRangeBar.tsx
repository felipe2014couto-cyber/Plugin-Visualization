import React, { FormEvent, useEffect, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { useStyles2 } from '@grafana/ui';
import {
  formatAbsoluteTime,
  formatPreciseDuration,
  formatRelativeDuration,
  moveTimeSelectionToNow,
  parseTimeExpression,
  resolveTimeSelection,
  shiftTimeSelection,
  type DisplayTimeSelection,
} from '../../time/timeRange';

export interface TimeRangeBarProps {
  selection: DisplayTimeSelection;
  onChange: (selection: DisplayTimeSelection) => void;
  compact?: boolean;
  presentationMode?: boolean;
  preciseDuration?: boolean;
}

const QUICK_RANGES = [
  { label: '1 h', expression: '1h' },
  { label: '8 h', expression: '8h' },
  { label: '1 d', expression: '1d' },
  { label: '1 w', expression: '1w' },
  { label: '1 mo', expression: '1mo' },
] as const;

export function TimeRangeBar({
  selection,
  onChange,
  compact = false,
  presentationMode = false,
  preciseDuration = false,
}: TimeRangeBarProps) {
  const styles = useStyles2(getStyles);
  const [startExpression, setStartExpression] = useState(selection.startExpression);
  const [endExpression, setEndExpression] = useState(selection.endExpression);
  const [error, setError] = useState(false);
  const [quickRangesOpen, setQuickRangesOpen] = useState(false);
  const [customDuration, setCustomDuration] = useState('');
  const [durationError, setDurationError] = useState(false);

  useEffect(() => {
    setStartExpression(selection.startExpression);
    setEndExpression(selection.endExpression);
    setError(false);
  }, [selection]);

  const apply = (event?: FormEvent) => {
    event?.preventDefault();
    const next = resolveTimeSelection(startExpression, endExpression);
    if (!next) {
      setError(true);
      return;
    }
    setError(false);
    setQuickRangesOpen(false);
    onChange(next);
  };

  const shift = (direction: -1 | 1) => {
    setQuickRangesOpen(false);
    onChange(shiftTimeSelection(selection, direction));
  };
  const now = () => {
    setQuickRangesOpen(false);
    onChange(moveTimeSelectionToNow(selection));
  };
  const duration = preciseDuration
    ? formatPreciseDuration(selection.range.to - selection.range.from)
    : formatRelativeDuration(selection.range.to - selection.range.from);
  const selectQuickRange = (expression: string) => {
    const next = resolveTimeSelection(`*-${expression}`, '*');
    if (next) {
      onChange(next);
      setQuickRangesOpen(false);
    }
  };

  const applyCustomDuration = () => {
    const expression = customDuration.trim().toLowerCase().replace(/^(\d+)\s+(?=[a-z])/, '$1');
    const end = selection.range.to;
    const start = /^(?:[1-9]\d*)(?:s|m|h|d|w|mo)$/.test(expression)
      ? parseTimeExpression(`*-${expression}`, end)
      : undefined;
    if (start === undefined || !Number.isFinite(new Date(start).getTime()) || start >= end) {
      setDurationError(true);
      return;
    }
    onChange({
      startExpression: selection.endExpression === '*' ? `*-${expression}` : formatAbsoluteTime(start),
      endExpression: selection.endExpression,
      range: { from: start, to: end },
    });
    setQuickRangesOpen(false);
  };

  const isPres = presentationMode;

  return (
    <form
      className={`${styles.bar} ${isPres ? styles.presentationBar : (compact ? styles.compactBar : '')}`}
      data-testid="time-range-bar"
      aria-label="Período do display"
      onSubmit={apply}
    >
      {quickRangesOpen && (
        <div className={`${styles.quickRanges} ${compact || isPres ? styles.compactQuickRanges : ''}`} role="group" aria-label="Períodos rápidos" data-testid="time-range-presets">
          <input
            className={styles.customDuration}
            aria-label="Duração personalizada"
            aria-invalid={durationError}
            placeholder="Ex.: 45m"
            autoFocus
            value={customDuration}
            onChange={(event) => {
              setCustomDuration(event.target.value);
              setDurationError(false);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                applyCustomDuration();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setQuickRangesOpen(false);
              }
            }}
          />
          <button type="button" className={styles.quickRange} onClick={applyCustomDuration}>Aplicar</button>
          {durationError && <span className={styles.error} role="alert">Use uma duração como 45m ou 2h.</span>}
          {QUICK_RANGES.map((quickRange) => {
            const selected = selection.endExpression === '*' && selection.startExpression === `*-${quickRange.expression}`;
            return (
              <button
                key={quickRange.expression}
                type="button"
                className={selected ? styles.quickRangeActive : styles.quickRange}
                aria-pressed={selected}
                data-testid={`time-range-preset-${quickRange.expression}`}
                onClick={() => selectQuickRange(quickRange.expression)}
              >
                {quickRange.label}
              </button>
            );
          })}
        </div>
      )}
      <input
        className={error ? (isPres ? styles.presentationInputError : styles.inputError) : (isPres ? styles.presentationInput : styles.input)}
        value={startExpression}
        data-testid="time-range-start"
        aria-label="Início do período"
        title="Início: use *-8h, *-30m ou uma data"
        onChange={(event) => setStartExpression(event.target.value)}
      />
      <button type="submit" className={isPres ? styles.presentationIconButton : styles.iconButton} data-testid="time-range-apply" aria-label="Aplicar período" title="Aplicar período">
        <RefreshIcon />
      </button>
      <div className={isPres ? styles.presentationNavigation : styles.navigation} role="group" aria-label="Navegar no tempo">
        <button type="button" className={isPres ? styles.presentationArrowButton : styles.arrowButton} data-testid="time-range-back" aria-label="Período anterior" title="Período anterior" onClick={() => shift(-1)}><span className={isPres ? styles.presentationArrowLeft : styles.arrowLeft} /></button>
        <button
          type="button"
          className={isPres ? styles.presentationDuration : styles.duration}
          data-testid="time-range-duration"
          title="Selecionar duração do período"
          aria-label="Selecionar duração do período"
          aria-expanded={quickRangesOpen}
          onClick={() => {
            if (!quickRangesOpen) {
              setCustomDuration('');
              setDurationError(false);
            }
            setQuickRangesOpen(!quickRangesOpen);
          }}
        >
          {duration}
        </button>
        <button type="button" className={isPres ? styles.presentationArrowButton : styles.arrowButton} data-testid="time-range-forward" aria-label="Próximo período" title="Próximo período" onClick={() => shift(1)}><span className={isPres ? styles.presentationArrowRight : styles.arrowRight} /></button>
      </div>
      {error && <span className={styles.error} role="alert">Período inválido</span>}
      <button type="button" className={isPres ? styles.presentationNowButton : styles.nowButton} data-testid="time-range-now" onClick={now}>Agora</button>
      <input
        className={error ? (isPres ? styles.presentationInputError : styles.inputError) : (isPres ? styles.presentationInput : styles.input)}
        value={endExpression}
        data-testid="time-range-end"
        aria-label="Fim do período"
        title="Fim: use *, um tempo relativo ou uma data"
        onChange={(event) => setEndExpression(event.target.value)}
      />
    </form>
  );
}

const getStyles = (_theme: GrafanaTheme2) => ({
  bar: css`
    position: relative;
    display: flex;
    align-items: center;
    flex: 0 0 68px;
    min-height: 68px;
    gap: 10px;
    margin: 8px;
    padding: 8px 12px;
    box-sizing: border-box;
    color: var(--text-secondary);
    background: var(--surface-primary);
    border: 1px solid var(--border-color);
    border-radius: 14px;
    background: linear-gradient(110deg, var(--surface-primary), var(--surface-secondary));
    overflow: visible;
  `,
  compactBar: css`
    flex: 0 0 44px;
    min-height: 44px;
    margin: 0;
    padding: 5px 12px;
    border-right: 0;
    border-left: 0;
    border-radius: 0;
  `,
  quickRanges: css`
    position: absolute;
    z-index: 4;
    left: 50%;
    bottom: 100%;
    max-width: 100%;
    width: max-content;
    box-sizing: border-box;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    padding: 5px 7px;
    border: 1px solid var(--accent);
    border-bottom: 0;
    background: var(--surface-elevated);
    box-shadow: var(--shadow);
  `,
  compactQuickRanges: css`
    top: calc(100% + 1px);
    bottom: auto;
    border-top: 0;
    border-bottom: 1px solid var(--accent);
  `,
  customDuration: css`
    width: 96px;
    height: 31px;
    box-sizing: border-box;
    padding: 0 8px;
    border: 1px solid var(--border-color);
    border-radius: 4px;
    color: var(--text-primary);
    background: var(--input-bg);

    &:focus { outline-color: var(--accent); }
    &[aria-invalid="true"] { border-color: var(--danger); }
  `,
  quickRange: css`
    min-width: 52px;
    height: 31px;
    padding: 0 12px;
    border: 1px solid var(--border-color);
    border-radius: 4px;
    color: var(--text-primary);
    background: var(--button-bg);
    cursor: pointer;
    font-size: 14px;

    &:hover { background: var(--button-hover); border-color: var(--accent-hover); }
  `,
  quickRangeActive: css`
    min-width: 52px;
    height: 31px;
    padding: 0 12px;
    border: 1px solid var(--accent);
    border-radius: 4px;
    color: var(--accent-contrast);
    background: var(--accent);
    cursor: pointer;
    font-size: 14px;
  `,
  input: css`
    width: 205px;
    height: 44px;
    box-sizing: border-box;
    padding: 4px 12px;
    border: 1px solid var(--border-color);
    border-radius: 12px;
    outline: none;
    color: var(--text-primary);
    background: var(--input-bg);
    text-align: center;

    &:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--focus-ring);
    }
  `,
  inputError: css`
    width: 205px;
    height: 44px;
    box-sizing: border-box;
    padding: 4px 12px;
    border: 1px solid var(--danger);
    border-radius: 2px;
    outline: none;
    color: var(--text-primary);
    background: var(--input-bg);
    text-align: center;
  `,
  iconButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 46px;
    height: 44px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 12px;
    background: var(--button-bg);
    color: var(--text-secondary);
    cursor: pointer;

    &:hover { color: var(--text-primary); background: var(--button-hover); }
  `,
  navigation: css`
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    margin: 0 auto;
  `,
  arrowButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 48px;
    height: 44px;
    padding: 0;
    border: 1px solid var(--border-color);
    border-radius: 12px;
    background: var(--button-bg);
    cursor: pointer;
  `,
  arrowLeft: css`
    width: 0;
    height: 0;
    border-top: 10px solid transparent;
    border-bottom: 10px solid transparent;
    border-right: 28px solid var(--text-secondary);
  `,
  arrowRight: css`
    width: 0;
    height: 0;
    border-top: 10px solid transparent;
    border-bottom: 10px solid transparent;
    border-left: 28px solid var(--text-secondary);
  `,
  duration: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 126px;
    height: 44px;
    box-sizing: border-box;
    border: 1px solid var(--border-color);
    border-radius: 12px;
    color: var(--text-secondary);
    background: var(--button-bg);
    font-size: 12px;
    cursor: pointer;

    &:hover { color: var(--text-primary); border-color: var(--accent-hover); }
  `,
  nowButton: css`
    width: 136px;
    height: 44px;
    border: 1px solid var(--accent);
    border-radius: 12px;
    color: var(--text-primary);
    background: var(--selection-bg);
    cursor: pointer;

    &:hover { color: var(--text-primary); border-color: var(--accent-hover); }
  `,
  error: css`
    color: var(--danger);
    font-size: 10px;
    white-space: nowrap;
  `,
  presentationBar: css`
    position: relative;
    display: flex;
    align-items: center;
    flex: 0 0 38px;
    min-height: 38px;
    gap: 6px;
    margin: 2px 8px;
    padding: 3px 10px;
    box-sizing: border-box;
    color: var(--text-secondary);
    background: var(--surface-primary);
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: linear-gradient(110deg, var(--surface-primary), var(--surface-secondary));
    overflow: visible;
  `,
  presentationInput: css`
    width: 142px;
    height: 30px;
    box-sizing: border-box;
    padding: 2px 8px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    outline: none;
    color: var(--text-primary);
    background: var(--input-bg);
    text-align: center;
    font-size: 11px;

    &:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--focus-ring);
    }
  `,
  presentationInputError: css`
    width: 142px;
    height: 30px;
    box-sizing: border-box;
    padding: 2px 8px;
    border: 1px solid var(--danger);
    border-radius: 2px;
    outline: none;
    color: var(--text-primary);
    background: var(--input-bg);
    text-align: center;
    font-size: 11px;
  `,
  presentationIconButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 30px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 8px;
    background: var(--button-bg);
    color: var(--text-secondary);
    cursor: pointer;

    &:hover { color: var(--text-primary); background: var(--button-hover); }

    svg {
      width: 14px;
      height: 14px;
    }
  `,
  presentationNavigation: css`
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    margin: 0 auto;
  `,
  presentationArrowButton: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    background: var(--button-bg);
    cursor: pointer;
  `,
  presentationArrowLeft: css`
    width: 0;
    height: 0;
    border-top: 7px solid transparent;
    border-bottom: 7px solid transparent;
    border-right: 19px solid var(--text-secondary);
  `,
  presentationArrowRight: css`
    width: 0;
    height: 0;
    border-top: 7px solid transparent;
    border-bottom: 7px solid transparent;
    border-left: 19px solid var(--text-secondary);
  `,
  presentationDuration: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 88px;
    height: 30px;
    box-sizing: border-box;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    color: var(--text-secondary);
    background: var(--button-bg);
    font-size: 11px;
    cursor: pointer;

    &:hover { color: var(--text-primary); border-color: var(--accent-hover); }
  `,
  presentationNowButton: css`
    width: 95px;
    height: 30px;
    border: 1px solid var(--accent);
    border-radius: 8px;
    color: var(--text-primary);
    background: var(--selection-bg);
    font-size: 11px;
    cursor: pointer;

    &:hover { color: var(--text-primary); border-color: var(--accent-hover); }
  `,
});

function RefreshIcon() {
  return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M19 7v5h-5" /><path d="M18 12a7 7 0 1 1-2-5" /></svg>;
}
