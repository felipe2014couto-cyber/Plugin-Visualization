import React, { useCallback, useMemo, useEffect, useRef } from 'react';
import { css, cx } from '@emotion/css';
import { programmingFitScript, programmingFitStyle } from './programmingContentFit';
import type { ProgrammingDocument, ProgrammingPiPointContext } from './ProgrammingTypes';

interface ProgrammingPreviewProps {
  document: ProgrammingDocument;
  piPoints?: ProgrammingPiPointContext[];
  status?: string;
  fill?: boolean;
  transparentBackground?: boolean;
}

function escapeScriptEnd(value: string): string {
  return value.replace(/<\s*\/\s*script/gi, '<\\/script');
}

function escapeStyleEnd(value: string): string {
  return value.replace(/<\s*\/\s*style/gi, '<\\/style');
}

function serializeContext(piPoints: ProgrammingPiPointContext[] = []): string {
  const piPointsByName = Object.fromEntries(piPoints.map((point) => [point.name, point]));
  return JSON.stringify({
    // piPoint permanece como atalho de compatibilidade para a primeira tag.
    piPoint: piPoints[0] ?? null,
    piPoints,
    piPointsByName,
  })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

export function buildProgrammingSrcDoc(document: ProgrammingDocument, piPoints?: ProgrammingPiPointContext[]): string {
  const script = escapeScriptEnd(document.javascript);
  const style = escapeStyleEnd(document.css);
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>${style}</style><style>${programmingFitStyle}</style></head>
<body><div id="pims-programming-content">${document.html}</div><script>
window.pimsVision = Object.freeze(${serializeContext(piPoints)});
// HTML Graphics uses a DOM root and Grafana data frames with vector access.
window.htmlNode = document;
function asVector(values) {
  values.get = (index) => values[index];
  values.toArray = () => Array.from(values);
  return values;
}
Object.defineProperty(window, 'data', {
  get: () => ({
    series: window.pimsVision.piPoints.map((point) => {
      const samples = point.samples || [];
      return { name: point.name, fields: [
        { name: 'Time', type: 'time', values: asVector(samples.map(sample => sample.timestamp)) },
        { name: point.name, type: typeof point.value === 'string' ? 'string' : 'number',
          values: asVector(samples.map(sample => sample.value)) },
      ] };
    }),
  }),
});
window.addEventListener('message', function(event) {
  if (event.source === window.parent && event.data && event.data.type === 'PIMS_VISION_UPDATE') {
    window.pimsVision = Object.freeze(event.data.payload);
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

export function ProgrammingPreview({ document, piPoints, status, fill = false, transparentBackground = false }: ProgrammingPreviewProps) {
  const { html, css: style, javascript } = document;
  const srcDoc = useMemo(() => buildProgrammingSrcDoc({ type: 'programming', html, css: style, javascript }), [html, style, javascript]);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const sendPoints = useCallback(() => {
    const points = piPoints ?? [];
    iframeRef.current?.contentWindow?.postMessage({
      type: 'PIMS_VISION_UPDATE',
      payload: {
        piPoint: points[0] ?? null,
        piPoints: points,
        piPointsByName: Object.fromEntries(points.map((point) => [point.name, point])),
      }
    }, '*');
  }, [piPoints]);
  useEffect(sendPoints, [sendPoints]);

  return (
    <div className={cx(
      styles.previewFrame,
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
        onLoad={sendPoints}
        className={cx(styles.iframe, transparentBackground && styles.transparentBackground)}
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
