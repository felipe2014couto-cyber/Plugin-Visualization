import React, { useCallback, useMemo, useEffect, useRef } from 'react';
import { css, cx } from '@emotion/css';
import { programmingFitScript, programmingFitStyle } from './programmingContentFit';
import { BusinessChartsPreview } from './BusinessChartsPreview';
import type { ProgrammingDocument, ProgrammingPiPointContext, ProgrammingSipContext } from './ProgrammingTypes';

interface ProgrammingPreviewProps {
  document: ProgrammingDocument;
  piPoints?: ProgrammingPiPointContext[];
  sip?: ProgrammingSipContext;
  status?: string;
  fill?: boolean;
  transparentBackground?: boolean;
  visualizationTheme?: 'dark' | 'light';
}

function escapeScriptEnd(value: string): string {
  return value.replace(/<\s*\/\s*script/gi, '<\\/script');
}

function escapeStyleEnd(value: string): string {
  return value.replace(/<\s*\/\s*style/gi, '<\\/style');
}

function serializeContext(piPoints: ProgrammingPiPointContext[] = [], sip?: ProgrammingSipContext): string {
  const piPointsByName = Object.fromEntries(piPoints.map((point) => [point.name, point]));
  return JSON.stringify({
    // piPoint permanece como atalho de compatibilidade para a primeira tag.
    piPoint: piPoints[0] ?? null,
    piPoints,
    piPointsByName,
    sip: sip ?? { enabled: false, status: 'disabled', columns: [], rows: [], rowCount: 0, truncated: false },
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

export function buildProgrammingSrcDoc(
  document: ProgrammingDocument,
  piPoints?: ProgrammingPiPointContext[],
  sip?: ProgrammingSipContext,
  visualizationTheme?: 'dark' | 'light',
): string {
  const script = escapeScriptEnd(document.javascript);
  const style = escapeStyleEnd(document.css);
  const themeStyle = visualizationTheme === 'dark'
    ? 'html,body{background:#0b0f17;color:#f8fafc;}'
    : '';
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src http: https:; object-src 'none'; form-action 'none'; base-uri 'none'; navigate-to 'none'"><style>${themeStyle}</style><style>${style}</style><style>${programmingFitStyle}</style></head>
<body><div id="pims-programming-content">${document.html}</div><script>
window.pimsVision = Object.freeze(${serializeContext(piPoints, sip)});
// HTML Graphics uses a DOM root and Grafana data frames with vector access.
window.htmlNode = document;
function asVector(values) {
  values.get = (index) => values[index];
  values.toArray = () => Array.from(values);
  return values;
}
Object.defineProperty(window, 'data', {
  get: () => ({
    series: [
      ...window.pimsVision.piPoints.map((point) => {
      const samples = point.samples || [];
      return { name: point.name, fields: [
        { name: 'Time', type: 'time', values: asVector(samples.map(sample => sample.timestamp)) },
        { name: point.name, type: typeof point.value === 'string' ? 'string' : 'number',
          values: asVector(samples.map(sample => sample.value)) },
      ] };
      }),
      ...(window.pimsVision.sip && window.pimsVision.sip.enabled ? [{ name: 'SIP', fields: [
        ...window.pimsVision.sip.columns.map((column) => ({
          name: column,
          type: (() => {
            const row = window.pimsVision.sip.rows.find((candidate) => candidate[column] !== null && candidate[column] !== undefined);
            const value = row && row[column];
            return value === null || value === undefined ? 'string' : typeof value;
          })(),
          values: asVector(window.pimsVision.sip.rows.map((row) => row[column])),
        })),
      ] }] : []),
    ],
  }),
});
window.addEventListener('message', function(event) {
  const payload = event.data && event.data.payload;
  if (event.source === window.parent && event.data && event.data.type === 'PIMS_VISION_UPDATE'
    && payload && typeof payload === 'object' && Array.isArray(payload.piPoints)
    && payload.piPointsByName && typeof payload.piPointsByName === 'object'
    && payload.sip && typeof payload.sip === 'object' && Array.isArray(payload.sip.rows)) {
    window.pimsVision = Object.freeze(payload);
    window.dispatchEvent(new Event('pims-vision-update'));
  }
});
</script><script>try {\n${script}\n
const refreshImportedPanel = typeof atualizar === 'function' ? atualizar
  : typeof updatePanel === 'function' ? updatePanel : null;
if (refreshImportedPanel) {
  window.addEventListener('pims-vision-update', refreshImportedPanel);
}
} catch (error) {\n  const output = document.createElement('pre');\n  output.textContent = String(error);\n  output.style.cssText = 'color:#f87171;white-space:pre-wrap;font:12px monospace;padding:8px';\n  document.getElementById('pims-programming-content').appendChild(output);\n}
</script><script>${programmingFitScript}</script></body></html>`;
}

export function ProgrammingPreview(props: ProgrammingPreviewProps) {
  if (props.document.mode === 'business-charts') {
    return <BusinessChartsPreview chartFunction={props.document.chartFunction} piPoints={props.piPoints}
      sip={props.sip} fill={Boolean(props.fill)} status={props.status} />;
  }
  return <HtmlProgrammingPreview {...props} />;
}

function HtmlProgrammingPreview({ document, piPoints, sip, status, fill = false, transparentBackground = false, visualizationTheme }: ProgrammingPreviewProps) {
  const { html, css: style, javascript } = document;
  const effectiveTheme = transparentBackground ? undefined : visualizationTheme;
  const srcDoc = useMemo(() => buildProgrammingSrcDoc({ type: 'programming', html, css: style, javascript }, undefined, undefined, effectiveTheme), [html, style, javascript, effectiveTheme]);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const sendContext = useCallback(() => {
    const points = piPoints ?? [];
    const piPointsByName = Object.fromEntries(points.map((point) => [point.name, point]));
    iframeRef.current?.contentWindow?.postMessage({
      type: 'PIMS_VISION_UPDATE',
      payload: {
        piPoint: points[0] ?? null,
        piPoints: points,
        piPointsByName,
        sip: sip ?? { enabled: false, status: 'disabled', columns: [], rows: [], rowCount: 0, truncated: false },
      }
    }, '*');
  }, [piPoints, sip]);
  useEffect(sendContext, [sendContext]);

  return (
    <div className={cx(
      styles.previewFrame,
      visualizationTheme === 'dark' && styles.darkBackground,
      fill && styles.fill,
      transparentBackground && styles.transparentBackground,
      fill && transparentBackground && styles.transparentElementFrame,
    )} data-testid="programming-preview">
      {status && <span role="status" className={styles.status}>{status}</span>}
      <iframe
        ref={iframeRef}
        title="Programming preview"
        sandbox="allow-scripts"
        srcDoc={srcDoc}
        onLoad={sendContext}
        className={cx(styles.iframe, visualizationTheme === 'dark' && styles.darkBackground, transparentBackground && styles.transparentBackground)}
      />
    </div>
  );
}

const styles = {
  status: css({
    position: 'absolute',
    right: 4,
    bottom: 4,
    padding: '2px 6px',
    background: '#111923',
    color: '#fff',
    fontSize: 12,
  }),
  previewFrame: css({
    position: 'relative',
    display: 'flex',
    flex: '1 1 220px',
    minHeight: 180,
    overflow: 'hidden',
    border: '1px solid var(--border-color, #2b394a)',
    borderRadius: 6,
    background: '#ffffff',
  }),
  darkBackground: css({ background: '#0b0f17' }),
  transparentBackground: css({ background: 'transparent' }),
  transparentElementFrame: css({ border: 0, borderRadius: 0 }),
  fill: css({
    width: '100%',
    height: '100%',
    minHeight: 0,
    boxSizing: 'border-box',
  }),
  iframe: css({
    display: 'block',
    width: '100%',
    minHeight: 0,
    border: 0,
    background: '#ffffff',
  }),
};
