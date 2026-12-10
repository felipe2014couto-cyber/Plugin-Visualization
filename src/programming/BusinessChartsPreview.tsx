import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getDefaultTimeRange, LoadingState, toDataFrame } from '@grafana/data';
import { config, PanelRenderer } from '@grafana/runtime';
import { BUSINESS_CHARTS_PLUGIN_ID, createBusinessChartsFrames, DEFAULT_BUSINESS_CHART_FUNCTION, type BusinessChartsSipData } from './businessChartsData';
import type { ProgrammingPiPointContext } from './ProgrammingTypes';

interface BusinessChartsPreviewProps {
  chartFunction?: string;
  piPoints?: ProgrammingPiPointContext[];
  sip?: BusinessChartsSipData;
  fill: boolean;
  status?: string;
}

export function BusinessChartsPreview({ chartFunction, piPoints, sip, fill, status }: BusinessChartsPreviewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const available = Boolean(config.panels?.[BUSINESS_CHARTS_PLUGIN_ID] && PanelRenderer);
  const frames = useMemo(() => createBusinessChartsFrames(piPoints ?? [], sip), [piPoints, sip]);
  const timeRange = useMemo(getDefaultTimeRange, []);
  const data = useMemo(() => ({
    timeRange,
    state: LoadingState.Done,
    series: frames.map((frame) => toDataFrame({ ...frame, ...(frame.name === 'SIP' ? { refId: 'A' } : {}) })),
  }), [frames, timeRange]);
  const options = useMemo(() => ({
    editorMode: 'code',
    renderer: 'svg',
    getOption: chartFunction ?? DEFAULT_BUSINESS_CHART_FUNCTION,
  }), [chartFunction]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = host;
      setSize((current) => current.width === width && current.height === height ? current : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={hostRef} data-testid="business-charts-preview" style={{ flex: 1, width: '100%', height: fill ? '100%' : undefined, minHeight: fill ? 0 : 220, overflow: 'hidden' }}>
      {available ? (
        <>
          {status && <div role="status">{status}</div>}
          {size.width > 0 && size.height > 0 && (
            <PanelRenderer
              pluginId={BUSINESS_CHARTS_PLUGIN_ID}
              title="Business Charts"
              data={data}
              width={size.width}
              height={size.height}
              options={options}
            />
          )}
        </>
      ) : <div role="status">Instale o plugin Business Charts no Grafana para renderizar este gráfico.</div>}
    </div>
  );
}
