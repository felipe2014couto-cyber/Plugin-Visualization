import type { DisplayDocument } from '../display/displayDocument';
import type { SqlTableElement } from '../display/createSqlTable';
import { getTrendSeries, type TrendElement } from '../display/createTrend';
import { PI_DATASOURCE_TYPE } from '../pi/piDataSource';
import type { ProgrammingElement } from '../display/createProgramming';
import { isPiPointBinding, piBindingResultKey, type PiPointBinding } from '../pi/piPointBinding';

export interface NativeShareOptions {
  display: DisplayDocument;
  refIds: Record<string, string>;
  limitRefIds?: string[];
  sipDashboardUid?: string;
  sipRevisions?: Record<string, string>;
}

export function createNativeSharePanel(document: DisplayDocument, sipShare?: { dashboardUid: string; revisions: Record<string, string> }) {
  const refIds: Record<string, string> = {};
  const limitRefIds: string[] = [];
  const targets: Array<Record<string, unknown>> = [];
  const publicBindings = new Map<string, PiPointBinding>();
  const addBinding = (binding: PiPointBinding, mode: 'recorded' | 'snapshot' | 'trend', limit = false) => {
    const key = piBindingResultKey(binding) + `:${mode}`;
    const existing = publicBindings.get(key);
    if (existing) {
      if (limit && !limitRefIds.includes(existing.pointName)) { limitRefIds.push(existing.pointName); }
      return existing;
    }
    const refId = 'PI' + (targets.length + 1);
    const isAf = Boolean(binding.afElementPath);
    const segments = isAf
      ? binding.afElementPath!.split('\\').filter(Boolean).map((segment) => ({ label: segment, value: { value: segment } }))
      : [{ label: binding.serverPath, value: { value: binding.serverPath } }];
    targets.push({
      refId,
      datasource: { type: PI_DATASOURCE_TYPE, uid: binding.dataSourceUid },
      target: isAf ? `${binding.afElementPath};${binding.pointName}` : `${binding.serverPath};${binding.pointName}`,
      ...(isAf ? { elementPath: binding.afElementPath } : {}),
      segments,
      attributes: [{ label: binding.pointName, value: { value: binding.pointName } }],
      isPiPoint: !isAf,
      useLastValue: { enable: mode === 'snapshot' },
      digitalStates: { enable: true },
      interpolate: { enable: false },
      // GPA's /value?time endpoint resolves the value at the selected end.
      // Its /recorded endpoint with Outside fails for these PI points, so
      // historical series use Inside and snapshots use /value?time.
      recordedValues: { enable: mode === 'recorded', maxNumber: 360, boundaryType: 'Inside' },
      summary: { enable: false, types: [] },
      useUnit: { enable: true },
      expression: '',
    });
    if (limit) {limitRefIds.push(refId);}
    const publicBinding = { dataSourceUid: 'grafana', serverPath: 'public', pointName: refId };
    refIds[piBindingResultKey(publicBinding)] = refId;
    publicBindings.set(key, publicBinding);
    return publicBinding;
  };
  const rewriteElementBindings = (props: Record<string, unknown>): Record<string, unknown> => {
    const next: Record<string, unknown> = { ...props };
    if (isPiPointBinding(props.binding)) {
      next.binding = addBinding(props.binding, 'snapshot');
    }
    const multistate = props.multistate as { sourceBinding?: unknown } | undefined;
    if (multistate && isPiPointBinding(multistate.sourceBinding)) {
      next.multistate = { ...multistate, sourceBinding: addBinding(multistate.sourceBinding, 'snapshot') };
    }
    const backgroundMultistate = props.backgroundMultistate as { sourceBinding?: unknown } | undefined;
    if (backgroundMultistate && isPiPointBinding(backgroundMultistate.sourceBinding)) {
      next.backgroundMultistate = { ...backgroundMultistate, sourceBinding: addBinding(backgroundMultistate.sourceBinding, 'snapshot') };
    }
    return next;
  };
  const elements = document.elements.map((element) => {
    if (element.type === 'sql-table') {
      const { result, style, viewMode, xAxis, yAxes, title, showTitle, paginationSize } = (element as SqlTableElement).properties;
      return {
        ...element,
        properties: {
          sql: '',
          style, viewMode, xAxis, yAxes, title, showTitle, paginationSize,
          result: result ? {
            rows: result.rows, row_count: result.row_count, max_rows: result.max_rows, truncated: result.truncated,
          } : undefined,
        },
      };
    }

    if (element.type === 'programming') {
      const { html, css, javascript, lastValue, query, transparentBackground, mode, chartFunction, sip } = (element as ProgrammingElement).properties;
      if (sip?.enabled && !sipShare?.revisions[element.id]) {
        throw new Error('Conecte-se ao SIP e salve a consulta antes de compartilhar.');
      }
      return {
        ...element,
        properties: {
          html, css, javascript, lastValue, transparentBackground, mode, chartFunction,
          ...(sip?.enabled ? { sip: { enabled: true, sql: '', refreshMode: sip.refreshMode, refreshIntervalMs: sip.refreshIntervalMs } } : {}),
          query: query.map(({ name, binding, unit }) => {
            if (!isPiPointBinding(binding) || binding.afElementPath) {
              throw new Error('O piloto aceita Programming vinculado diretamente a pontos PI.');
            }
            const isLimit = /_LIM_(INF|SUP)$/i;
            const limit = isLimit.test(name) || isLimit.test(binding.pointName);
            return { name, unit, binding: addBinding(binding, lastValue === true || limit ? 'snapshot' : 'recorded', limit) };
          }),
        },
      };
    }

    if (
      element.type === 'text' ||
      element.type === 'shape' ||
      element.type === 'rectangle' ||
      element.type === 'ellipse' ||
      element.type === 'line' ||
      element.type === 'polygon' ||
      element.type === 'group' ||
      element.type === 'image' ||
      element.type === 'library-symbol' ||
      element.type === 'graphic'
    ) {
      return {
        ...element,
        properties: rewriteElementBindings(element.properties as Record<string, unknown>),
      };
    }

    if (element.type === 'value') {
      const valueProps = element.properties as { binding?: unknown; calculationId?: string };
      if (valueProps.calculationId) {
        throw new Error('Valores com cálculo não podem ser publicados no modo externo.');
      }
      return { ...element, properties: rewriteElementBindings(valueProps as Record<string, unknown>) };
    }

    if (element.type !== 'trend') {
      throw new Error('O piloto aceita tendências PI, tabelas SIP, Programming, valores PI e elementos visuais.');
    }

    const trend = element as TrendElement;
    const { series: originalSeries, binding: originalBinding, ...properties } = trend.properties;
    const series = getTrendSeries(trend).map(({ binding, calculationId, ...presentation }) => {
      if (!isPiPointBinding(binding) || binding.afElementPath || calculationId) {
        throw new Error('O piloto aceita tendências vinculadas diretamente a pontos PI.');
      }
      const publicBinding = addBinding(binding, 'trend');
      return { ...presentation, legendLabel: presentation.legendLabel || binding.pointName, binding: publicBinding };
    });
    return { ...trend, properties: { ...properties, series } };
  });
  const options: NativeShareOptions = {
    display: { id: document.id, name: document.name, schemaVersion: document.schemaVersion, surface: document.surface, elements, timeSelection: document.timeSelection },
    refIds,
    limitRefIds,
    ...(sipShare ? { sipDashboardUid: sipShare.dashboardUid, sipRevisions: sipShare.revisions } : {}),
  };
  return {
    id: 1,
    type: 'pims-display-preview-panel',
    title: document.name,
    gridPos: { x: 0, y: 0, w: 24, h: 24 },
    datasource: { type: 'datasource', uid: '-- Mixed --' },
    targets,
    options,
  };
}
