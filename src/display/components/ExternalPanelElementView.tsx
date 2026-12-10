import React from 'react';
import { findExternalPanelDestination } from '../createExternalPanel';
import { isElementLocked } from '../createLocked';
import type { DisplayElement } from '../displayElement';

interface ExternalPanelElementViewProps {
  element: DisplayElement;
  editable: boolean;
}

export function ExternalPanelElementView({ element, editable }: ExternalPanelElementViewProps) {
  const { id, type, x, y, width, height } = element;
  const destination = findExternalPanelDestination(element.properties.destinationId);
  const srcDoc = destination && `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${destination.url}; style-src 'unsafe-inline'">
<meta name="referrer" content="no-referrer">
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>
</head><body><iframe title="${destination.label}" src="${destination.url}" referrerpolicy="no-referrer"></iframe></body></html>`;

  return (
    <g data-testid={`display-element-${id}`} data-element-id={id} data-element-type={type}>
      <foreignObject x={x} y={y} width={width} height={height} pointerEvents={editable ? 'none' : 'all'}>
        {srcDoc && destination ? (
          <iframe
            title={destination.label}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            tabIndex={editable ? -1 : undefined}
            srcDoc={srcDoc}
            style={{ display: 'block', width: '100%', height: '100%', border: 0 }}
          />
        ) : (
          <div role="status">Destino do painel externo não autorizado.</div>
        )}
      </foreignObject>
      {editable && (
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          fill="transparent"
          data-element-id={id}
          data-element-type={type}
          pointerEvents="all"
          style={{ cursor: isElementLocked(element) ? 'default' : 'move' }}
        />
      )}
    </g>
  );
}
