import React, { useEffect, useMemo } from 'react';
import { useProgrammingHistory } from './useProgrammingHistory';
import type { ProgrammingElement } from '../display/createProgramming';
import type { ValueRuntimeState } from '../display/runtime/valueRuntime';
import { ProgrammingPreview } from './ProgrammingPreview';
import type { ProgrammingPiPointContext } from './ProgrammingTypes';
import { cacheProgrammingSipResult, clearCachedProgrammingSipResult, getCachedProgrammingSipResult, useProgrammingSip } from './useProgrammingSip';
import { css } from '@emotion/css';
import type { DisplaySipAccess } from '../components/SqlQuery/oracleApi';

export interface ProgrammingDisplayElementViewProps {
  element: ProgrammingElement;
  runtimeStates: ReadonlyMap<string, ValueRuntimeState>;
  editable: boolean;
  range?: { from: number; to: number };
  refreshKey?: string;
  sipRefreshKey?: string;
  publicPoints?: ProgrammingPiPointContext[];
  displaySipAccess?: DisplaySipAccess;
}

export function getProgrammingConsumerId(elementId: string, index: number): string {
  return `${elementId}:programming:${index}`;
}

export function ProgrammingDisplayElementView({ element, runtimeStates, editable, range, refreshKey, sipRefreshKey, publicPoints, displaySipAccess }: ProgrammingDisplayElementViewProps) {
  const history = useProgrammingHistory(
    publicPoints === undefined ? element.properties.query : [],
    range?.from,
    range?.to,
    element.properties.lastValue !== false,
    refreshKey,
  );
  const displayAccess = displaySipAccess;
  const initialSipData = useMemo(() => displayAccess ? undefined : getCachedProgrammingSipResult(element.id, element.properties.sip, range), [displayAccess, element.id, element.properties.sip, range]);
  const sip = useProgrammingSip(element.properties.sip, {
    refreshKey: sipRefreshKey ?? refreshKey,
    range,
    automatic: true,
    followDisplayRefresh: Boolean(displayAccess) || !editable,
    displayAccess,
    elementId: element.id,
  }, initialSipData);
  useEffect(() => {
    if (displayAccess) {return;}
    if (!element.properties.sip?.enabled) {
      clearCachedProgrammingSipResult(element.id);
      return;
    }
    cacheProgrammingSipResult(element.id, element.properties.sip, sip.queryKey, sip.data, range);
  }, [displayAccess, element.id, element.properties.sip, range, sip.data, sip.queryKey]);
  const previewDocument = useMemo(() => ({
    type: 'programming' as const,
    html: element.properties.html,
    css: element.properties.css,
    javascript: element.properties.javascript,
    mode: element.properties.mode,
    chartFunction: element.properties.chartFunction,
  }), [element.properties.html, element.properties.css, element.properties.javascript, element.properties.mode, element.properties.chartFunction]);
  const piPoints: ProgrammingPiPointContext[] = element.properties.query.flatMap((item, index) => {
    const state = runtimeStates.get(getProgrammingConsumerId(element.id, index));
    return [{
      name: item.name,
      value: state?.status === 'success' ? state.result.value : null,
      ...(state?.status === 'success' && state.result.timestamp ? { timestamp: state.result.timestamp } : {}),
      unit: state?.status === 'success' ? state.result.unit ?? item.unit : item.unit,
    }];
  });
  return (
    <g data-testid={`display-element-${element.id}`} data-element-id={element.id} data-element-type={element.type}>
      <foreignObject
        x={element.x}
        y={element.y}
        width={element.width}
        height={element.height}
        pointerEvents={editable ? 'none' : 'all'}
      >
        <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
          <ProgrammingPreview
            fill
            transparentBackground={element.properties.transparentBackground === true}
            document={previewDocument}
            piPoints={publicPoints ?? (range ? history.points : piPoints)}
            sip={element.properties.sip?.enabled ? sip.data : undefined}
            status={range ? history.status : undefined}
          />
          {!editable && element.properties.sip?.enabled && sip.data.message && (
            <div className={styles.sipStatus} role="status" title={sip.data.message}>{sip.data.message}</div>
          )}
        </div>
      </foreignObject>
      {editable && (
        <rect
          x={element.x}
          y={element.y}
          width={element.width}
          height={element.height}
          fill="transparent"
          data-element-id={element.id}
          data-element-type={element.type}
          pointerEvents="all"
          style={{ cursor: 'move' }}
        />
      )}
    </g>
  );
}

const styles = {
  sipStatus: css({
    position: 'absolute',
    zIndex: 2,
    top: 4,
    right: 4,
    maxWidth: 'calc(100% - 8px)',
    padding: 3,
    borderRadius: 4,
    background: 'rgba(17, 25, 35, 0.9)',
    color: '#fff',
    font: '10px/1.3 sans-serif',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  }),
};
