import { BAR_TYPE } from './createBar';
import { BAR_CHART_TYPE, normalizeBarChartVisualOptions, type BarChartItem, type BarChartVisualOptions } from './createBarChart';
import { DEFAULT_RECTANGLE_PROPERTIES, RECTANGLE_TYPE } from './createRectangle';
import { GAUGE_TYPE, normalizeGaugeOptions } from './createGauge';
import { normalizeMultistateConfig, type MultistateConfig, type MultistateRule } from './multistate';
import { normalizeScaleOptions } from './scaleOptions';
import { DISPLAY_SCHEMA_VERSION } from './schemaVersion';
import { TREND_TYPE, trendSeriesColor, type TrendSeries, type TrendVisualOptions } from './createTrend';
import {
  DEFAULT_VALUE_VISUAL_OPTIONS,
  normalizeValueVisualOptions,
  VALUE_TYPE,
  type ValueVisualOptions,
} from './createValue';
import type { DisplayDocument } from './displayDocument';
import type { DisplayElement } from './displayElement';
import type { PiPointBinding } from '../pi/piPointBinding';
import { DEFAULT_TEXT_PROPERTIES, TEXT_TYPE } from './createText';
import { IMAGE_TYPE } from './createImage';
import { EXTERNAL_PANEL_TYPE, findExternalPanelDestination } from './createExternalPanel';
import { PROGRAMMING_TYPE } from './createProgramming';
import type { ProgrammingChartSettings } from '../programming/ProgrammingTypes';
import type { ProgrammingSipConfig } from '../programming/ProgrammingTypes';
import { getLibrarySymbolColor, LIBRARY_SYMBOL_TYPE } from './createLibrarySymbol';
import { findIndustrialSymbol, getIndustrialSymbolAssetUrl } from '../library';
import type { CalculationDefinition } from '../calculations/calculationEngine';
import { validatePeSchedule, type PeCalculationSchedule } from '../calculations/peSchedulerRuntime';
import { CALCULATION_TYPE } from './createCalculation';
import { GROUP_TYPE } from './createGroup';
import { defaultTableColumns, TABLE_COLUMNS, TABLE_TYPE, type TableColumnAlign, type TableColumnConfig, type TableDataItem, type TableMode } from './createTable';
import { SQL_TABLE_TYPE } from './createSqlTable';
import { XY_PLOT_TYPE, normalizeXYPlotProperties } from './createXYPlot';

export const DISPLAY_EXPORT_FORMAT = 'pims-vision-display';
export const DISPLAY_EXPORT_VERSION = 1;

export interface DisplayExportEnvelope {
  format: typeof DISPLAY_EXPORT_FORMAT;
  version: typeof DISPLAY_EXPORT_VERSION;
  document: DisplayDocument;
}

export class DisplayImportError extends Error {}

export function serializeDisplay(document: DisplayDocument): string {
  const envelope: DisplayExportEnvelope = {
    format: DISPLAY_EXPORT_FORMAT,
    version: DISPLAY_EXPORT_VERSION,
    document: portableDocument(document),
  };
  return JSON.stringify(envelope, null, 2);
}

export function serializeDisplayCsv(document: DisplayDocument): string {
  const portable = portableDocument(document);
  const headers = ['schemaVersion', 'displayId', 'displayName', 'surfaceWidth', 'surfaceHeight', 'backgroundColor', 'elementOrder', 'elementId', 'elementType', 'x', 'y', 'width', 'height', 'properties'];
  const rows = portable.elements.length === 0
    ? [[portable.schemaVersion, portable.id, portable.name, portable.surface.width, portable.surface.height, portable.surface.backgroundColor, '', '', '', '', '', '', '', '']]
    : portable.elements.map((element, index) => [
      portable.schemaVersion,
      portable.id,
      portable.name,
      portable.surface.width,
      portable.surface.height,
      portable.surface.backgroundColor,
      index,
      element.id,
      element.type,
      element.x,
      element.y,
      element.width,
      element.height,
      JSON.stringify(element.properties),
    ]);
  return [headers, ...rows].map((row) => row.map(escapeCsvValue).join(',')).join('\r\n') + '\r\n';
}

export function serializeDisplayXml(document: DisplayDocument): string {
  const portable = portableDocument(document);
  const elements = portable.elements.map((element, index) => [
    `      <element order="${index}" type="${escapeXml(element.type)}">`,
    `        <id>${escapeXml(element.id)}</id>`,
    '        <geometry>',
    `          <x>${element.x}</x>`,
    `          <y>${element.y}</y>`,
    `          <width>${element.width}</width>`,
    `          <height>${element.height}</height>`,
    '        </geometry>',
    serializeXmlValue('properties', element.properties, 8),
    '      </element>',
  ].join('\n')).join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<displayExport format="pims-vision-display" version="1">',
    '  <document>',
    `    <schemaVersion>${portable.schemaVersion}</schemaVersion>`,
    `    <id>${escapeXml(portable.id)}</id>`,
    `    <name>${escapeXml(portable.name)}</name>`,
    '    <surface>',
    `      <width>${portable.surface.width}</width>`,
    `      <height>${portable.surface.height}</height>`,
    `      <backgroundColor>${escapeXml(portable.surface.backgroundColor)}</backgroundColor>`,
    '    </surface>',
    '    <elements>',
    elements,
    '    </elements>',
    '  </document>',
    '</displayExport>',
  ].join('\n') + '\n';
}

export function parseImportedDisplay(input: string): DisplayDocument {
  if (input.trim() === '') {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  if (!isRecord(parsed) || parsed.format !== DISPLAY_EXPORT_FORMAT) {
    throw new DisplayImportError('Este arquivo não é um Display Visualization compatível.');
  }
  if (parsed.version !== DISPLAY_EXPORT_VERSION) {
    throw new DisplayImportError('Versão do arquivo não suportada.');
  }
  return portableDocument(parsed.document);
}

export type DisplayExportFileFormat = 'json' | 'csv' | 'xml';

export function getDisplayExportFileName(name: string, format: DisplayExportFileFormat = 'json'): string {
  const safe = name.trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '');
  return `${safe || 'display'}.pims-vision.${format}`;
}

function escapeCsvValue(value: unknown): string {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function escapeXml(value: unknown): string {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function serializeXmlValue(name: string, value: unknown, indent: number): string {
  const padding = ' '.repeat(indent);
  const tag = toXmlName(name);
  if (Array.isArray(value)) {
    return value.map((item) => serializeXmlValue(tag, item, indent)).join('\n');
  }
  if (value !== null && typeof value === 'object') {
    const children = Object.entries(value as Record<string, unknown>).map(([key, item]) => serializeXmlValue(key, item, indent + 2)).join('\n');
    return children ? `${padding}<${tag}>\n${children}\n${padding}</${tag}>` : `${padding}<${tag}/>`;
  }
  return `${padding}<${tag}>${escapeXml(value ?? '')}</${tag}>`;
}

function toXmlName(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9_.-]/g, '_');
  return /^[A-Za-z_]/.test(safe) ? safe : `item_${safe}`;
}

function portableDocument(input: unknown): DisplayDocument {
  if (!isRecord(input) || input.schemaVersion !== DISPLAY_SCHEMA_VERSION || !isNonEmptyString(input.id) || !isNonEmptyString(input.name)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  const surface = input.surface;
  if (!isRecord(surface) || !isPositiveFinite(surface.width) || !isPositiveFinite(surface.height) || typeof surface.backgroundColor !== 'string') {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  if (!Array.isArray(input.elements)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  const ids = new Set<string>();
  const elements = input.elements.map((element, index) => {
    let parsedElement: DisplayElement;
    try {
      parsedElement = portableElement(element);
    } catch (error) {
      const type = isRecord(element) ? String(element.type) : 'desconhecido';
      throw new DisplayImportError(`Elemento ${index + 1} (${type}): ${error instanceof Error ? error.message : 'configuracao invalida'}`);
    }
    if (ids.has(parsedElement.id)) {
      throw new DisplayImportError('Arquivo de Display inválido.');
    }
    ids.add(parsedElement.id);
    return parsedElement;
  });
  return {
    schemaVersion: DISPLAY_SCHEMA_VERSION,
    id: input.id,
    name: input.name,
    surface: { width: surface.width, height: surface.height, backgroundColor: surface.backgroundColor },
    elements,
    calculations: portableCalculations(input.calculations),
    ...(input.programming === undefined ? {} : { programming: portableProgrammingModule(input.programming) }),
  };
}

function portableProgrammingModule(input: unknown) {
  if (!isRecord(input) || typeof input.html !== 'string' || typeof input.css !== 'string' || typeof input.javascript !== 'string') {
    throw new DisplayImportError('Configuração Programming inválida.');
  }
  return {
    type: 'programming' as const,
    html: input.html,
    css: input.css,
    javascript: input.javascript,
    ...portableProgrammingChart(input),
    lastValue: input.lastValue !== false,
    ...(typeof input.transparentBackground === 'boolean' ? { transparentBackground: input.transparentBackground } : {}),
    query: portableProgrammingQuery(input.query),
    ...(input.sip === undefined ? {} : { sip: portableProgrammingSip(input.sip) }),
  };
}

function portableProgrammingChart(input: Record<string, unknown>): ProgrammingChartSettings {
  return {
    ...(input.mode === 'business-charts' || input.mode === 'html-graphics' ? { mode: input.mode } : {}),
    ...(typeof input.chartFunction === 'string' ? { chartFunction: input.chartFunction } : {}),
  };
}

function portableCalculations(input: unknown): CalculationDefinition[] {
  if (input === undefined) {
    return [];
  }
  if (!Array.isArray(input)) {
    throw new DisplayImportError('Cálculos de Display inválidos.');
  }
  return input.map((item) => {
    if (!isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.name) || !isNonEmptyString(item.expression) || !Array.isArray(item.inputs)) {
      throw new DisplayImportError('Cálculo de Display inválido.');
    }
    const inputs = item.inputs.map((inputItem) => {
      if (!isRecord(inputItem) || !isNonEmptyString(inputItem.name)) {
        throw new DisplayImportError('Entrada de cálculo inválida.');
      }
      return { name: inputItem.name, binding: portableBinding(inputItem.binding) };
    });
    return {
      id: item.id,
      name: item.name,
      ...(typeof item.description === 'string' ? { description: item.description } : {}),
      expression: item.expression,
      inputs,
      ...(item.schedule === undefined ? {} : { schedule: portablePeSchedule(item.schedule) }),
    };
  });
}

function portablePeSchedule(input: unknown): PeCalculationSchedule {
  if (!isRecord(input) || (input.type !== 'clock' && input.type !== 'event')) {
    throw new DisplayImportError('Schedule de cálculo inválido.');
  }
  const schedule: PeCalculationSchedule = input.type === 'clock'
    ? { type: 'clock', intervalSeconds: input.intervalSeconds as number, anchor: input.anchor as string }
    : { type: 'event', trigger: portableBinding(input.trigger), ...(typeof input.anchor === 'string' ? { anchor: input.anchor } : {}) };
  try {
    validatePeSchedule(schedule);
  } catch {
    throw new DisplayImportError('Schedule de cálculo inválido.');
  }
  return schedule;
}

function portableElement(input: unknown): DisplayElement {
  if (!isRecord(input) || !isNonEmptyString(input.id) || !isGeometry(input) || !isRecord(input.properties)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  const base = {
    id: input.id,
    type: input.type,
    x: input.x as number,
    y: input.y as number,
    width: input.width as number,
    height: input.height as number,
  };
  switch (input.type) {
    case EXTERNAL_PANEL_TYPE: {
      const destination = findExternalPanelDestination(input.properties.destinationId);
      if (!destination) {
        throw new DisplayImportError('Destino do painel externo não autorizado.');
      }
      return {
        ...base,
        type: EXTERNAL_PANEL_TYPE,
        properties: { destinationId: destination.id, ...portableLocked(input.properties) },
      };
    }
    case IMAGE_TYPE:
      if (typeof input.properties.src !== 'string' || !input.properties.src.startsWith('data:image/')) {
        throw new DisplayImportError('Imagem de Display inválida.');
      }
      return { ...base, type: IMAGE_TYPE, properties: { src: input.properties.src, alt: typeof input.properties.alt === 'string' ? input.properties.alt : 'Imagem', rotation: normalizeRotation(input.properties.rotation), ...portableLocked(input.properties), ...portableLink(input.properties) } };
    case PROGRAMMING_TYPE:
      if (typeof input.properties.html !== 'string' || typeof input.properties.css !== 'string' || typeof input.properties.javascript !== 'string') {
        throw new DisplayImportError('Elemento Programming inválido.');
      }
      return {
        ...base,
        type: PROGRAMMING_TYPE,
        properties: {
          html: input.properties.html,
          css: input.properties.css,
          javascript: input.properties.javascript,
          ...portableProgrammingChart(input.properties),
          lastValue: input.properties.lastValue !== false,
          ...(typeof input.properties.transparentBackground === 'boolean'
            ? { transparentBackground: input.properties.transparentBackground } : {}),
          query: portableProgrammingQuery(input.properties.query),
          ...(input.properties.sip === undefined ? {} : { sip: portableProgrammingSip(input.properties.sip) }),
          ...portableLocked(input.properties),
        },
      };
    case LIBRARY_SYMBOL_TYPE: {
      if (typeof input.properties?.symbolId !== 'string' || !input.properties.symbolId.trim()) {
        throw new DisplayImportError('Símbolo da Library inválido.');
      }
      const isPiVision = input.properties.symbolId.startsWith('pi-vision:');
      const symbol = !isPiVision ? findIndustrialSymbol(input.properties.symbolId) : undefined;

      return {
        ...base,
        type: LIBRARY_SYMBOL_TYPE,
        properties: {
          symbolId: symbol ? symbol.id : input.properties.symbolId,
          name: symbol ? symbol.name : (typeof input.properties.name === 'string' ? input.properties.name : 'Símbolo'),
          src: symbol ? getIndustrialSymbolAssetUrl(symbol) : (typeof input.properties.src === 'string' ? input.properties.src : ''),
          viewBox: symbol ? symbol.viewBox : (typeof input.properties.viewBox === 'string' ? input.properties.viewBox : '0 0 100 100'),
          color: getLibrarySymbolColor(input.properties),
          ...portableLink(input.properties),
          ...portableLocked(input.properties),
          rotation: normalizeRotation(input.properties.rotation),
          ...(typeof input.properties.flipHorizontal === 'boolean' ? { flipHorizontal: input.properties.flipHorizontal } : {}),
          ...(typeof input.properties.flipVertical === 'boolean' ? { flipVertical: input.properties.flipVertical } : {}),
          ...portableOptionalBinding(input.properties.binding),
          ...portableMultistate(input.properties.multistate),
        },
      };
    }
    case TEXT_TYPE:
      return { ...base, type: TEXT_TYPE, properties: {
        text: typeof input.properties.text === 'string' ? input.properties.text : DEFAULT_TEXT_PROPERTIES.text,
        color: typeof input.properties.color === 'string' ? input.properties.color : DEFAULT_TEXT_PROPERTIES.color,
        ...(typeof input.properties.backgroundColor === 'string' ? { backgroundColor: input.properties.backgroundColor } : {}),
        fontSize: isFiniteNumber(input.properties.fontSize) ? Math.max(8, Math.min(120, input.properties.fontSize)) : DEFAULT_TEXT_PROPERTIES.fontSize,
        textAlign: input.properties.textAlign === 'left' || input.properties.textAlign === 'right' ? input.properties.textAlign : 'center',
        rotation: normalizeRotation(input.properties.rotation),
        ...portableLink(input.properties),
        ...portableLocked(input.properties),
        ...portableOptionalBinding(input.properties.binding),
        ...portableMultistate(input.properties.multistate),
        ...portableBackgroundMultistate(input.properties.backgroundMultistate),
      } };
    case RECTANGLE_TYPE:
      return {
        ...base,
        type: RECTANGLE_TYPE,
        properties: {
          fill: typeof input.properties.fill === 'string' ? input.properties.fill : DEFAULT_RECTANGLE_PROPERTIES.fill,
          stroke: typeof input.properties.stroke === 'string' ? input.properties.stroke : DEFAULT_RECTANGLE_PROPERTIES.stroke,
          shape: input.properties.shape === 'ellipse'
            || input.properties.shape === 'line'
            || input.properties.shape === 'arc'
            || input.properties.shape === 'pentagon'
            || input.properties.shape === 'triangle'
            ? input.properties.shape
            : 'rectangle',
          rotation: normalizeRotation(input.properties.rotation),
          ...portableLink(input.properties),
          ...portableLocked(input.properties),
          ...portableOptionalBinding(input.properties.binding),
          ...portableMultistate(input.properties.multistate),
        },
      };
    case VALUE_TYPE:
      return { ...base, type: VALUE_TYPE, properties: {
        ...(input.properties._piVisionExplicitTransparent === true ? { _piVisionExplicitTransparent: true } : {}),
        ...(input.properties._piVisionSquareBackground === true ? { _piVisionSquareBackground: true } : {}),
        ...(input.properties._piVisionPreserveFontSize === true ? { _piVisionPreserveFontSize: true } : {}),
        ...(isNonEmptyString(input.properties.calculationId)
          ? { calculationId: input.properties.calculationId }
          : { binding: portableBinding(input.properties.binding) }),
        ...(isNonEmptyString(input.properties.engineeringUnit) ? { engineeringUnit: input.properties.engineeringUnit } : {}),
        visual: portableVisual(input.properties.visual),
        ...portableMultistate(input.properties.multistate),
        ...portableBackgroundMultistate(input.properties.backgroundMultistate),
        ...portableLocked(input.properties),
        ...portableLink(input.properties),
      } };
    case CALCULATION_TYPE:
      if (!isNonEmptyString(input.properties.calculationId)) {
        throw new DisplayImportError('Elemento de cálculo inválido.');
      }
      return { ...base, type: CALCULATION_TYPE, properties: {
        calculationId: input.properties.calculationId,
        visual: portableVisual(input.properties.visual),
        ...portableLocked(input.properties),
        ...portableLink(input.properties),
      } };
    case TREND_TYPE:
      return {
        ...base,
        type: TREND_TYPE,
        properties: {
          series: portableTrendSeries(input.properties),
          ...(isRecord(input.properties.visual) ? { visual: portableTrendVisual(input.properties.visual) } : {}),
          ...portableLocked(input.properties),
        },
      };
    case XY_PLOT_TYPE: {
      const xBinding = portableBinding(input.properties.xBinding);
      if (!xBinding) throw new DisplayImportError('XY Plot inválido.');
      const yBinding = input.properties.yBinding === undefined ? undefined : portableBinding(input.properties.yBinding);
      const ySeries = Array.isArray(input.properties.ySeries) ? input.properties.ySeries.flatMap((value) => {
        if (!isRecord(value)) return [];
        const binding = portableBinding(value.binding);
        return binding ? [{ ...value, binding }] : [];
      }) : undefined;
      return { ...base, type: XY_PLOT_TYPE, properties: { ...normalizeXYPlotProperties({ ...input.properties, xBinding, ...(yBinding ? { yBinding } : {}), ...(ySeries ? { ySeries: ySeries as any } : {}) } as any), ...portableLocked(input.properties) } };
    }
    case TABLE_TYPE:
      return { ...base, type: TABLE_TYPE, properties: { ...portableTable(input.properties), ...portableLocked(input.properties) } };
    case SQL_TABLE_TYPE:
      if (typeof input.properties.sql !== 'string') {
        throw new DisplayImportError('Tabela SQL inválida.');
      }
      return {
        ...base,
        type: SQL_TABLE_TYPE,
        properties: {
          sql: input.properties.sql,
          result: isRecord(input.properties.result) ? (input.properties.result as any) : undefined,
          ...portableLocked(input.properties),
        },
      };
    case GAUGE_TYPE:
      return { ...base, type: GAUGE_TYPE, properties: {
        ...portableOptionalBinding(input.properties.binding),
        ...(isNonEmptyString(input.properties.calculationId) ? { calculationId: input.properties.calculationId } : {}),
        ...(isNonEmptyString(input.properties.engineeringUnit) ? { engineeringUnit: input.properties.engineeringUnit } : {}),
        ...portableGauge(input.properties),
        ...portableMultistate(input.properties.multistate),
        ...portableLocked(input.properties),
        ...portableLink(input.properties),
      } };
    case BAR_TYPE:
      return { ...base, type: BAR_TYPE, properties: {
        ...portableOptionalBinding(input.properties.binding),
        ...(isNonEmptyString(input.properties.calculationId) ? { calculationId: input.properties.calculationId } : {}),
        ...(isNonEmptyString(input.properties.engineeringUnit) ? { engineeringUnit: input.properties.engineeringUnit } : {}),
        ...portableScale(input.properties),
        orientation: input.properties.orientation === 'horizontal' ? 'horizontal' : 'vertical',
        ...portableMultistate(input.properties.multistate),
        ...portableLocked(input.properties),
        ...portableLink(input.properties),
      } };
    case BAR_CHART_TYPE:
      return {
        ...base,
        type: BAR_CHART_TYPE,
        properties: {
          items: portableBarChartItems(input.properties),
          ...(isRecord(input.properties.visual) ? { visual: portableBarChartVisual(input.properties.visual) } : {}),
          ...portableLocked(input.properties),
        },
      };
    case GROUP_TYPE: {
      if (!Array.isArray(input.properties?.elements)) {
        throw new DisplayImportError('Grupo de Display inválido.');
      }
      return {
        ...base,
        type: GROUP_TYPE,
        properties: {
          elements: (input.properties.elements as unknown[]).map(portableElement),
          rotation: normalizeRotation(input.properties.rotation),
          ...portableLocked(input.properties),
          ...portableLink(input.properties),
        },
      };
    }
    default:
      throw new DisplayImportError('Tipo de elemento não suportado.');
  }
}

function portableProgrammingSip(input: unknown): ProgrammingSipConfig {
  if (!isRecord(input) || typeof input.enabled !== 'boolean' || typeof input.sql !== 'string') {
    throw new DisplayImportError('Configuração SIP do Programming inválida.');
  }
  const maxRows = input.maxRows === undefined ? 200 : input.maxRows;
  if (typeof maxRows !== 'number' || !Number.isInteger(maxRows) || maxRows < 1 || maxRows > 2000) {
    throw new DisplayImportError('Limite de linhas do Programming inválido.');
  }
  const refreshModeInput = input.refreshMode === undefined ? 'manual' : input.refreshMode;
  if (refreshModeInput !== 'manual' && refreshModeInput !== 'display' && refreshModeInput !== 'interval') {
    throw new DisplayImportError('Modo de atualização SIP inválido.');
  }
  const refreshMode = refreshModeInput as ProgrammingSipConfig['refreshMode'];
  const refreshIntervalMs = input.refreshIntervalMs === undefined ? 60_000 : input.refreshIntervalMs;
  if (typeof refreshIntervalMs !== 'number' || !Number.isInteger(refreshIntervalMs) || refreshIntervalMs < 30_000 || refreshIntervalMs > 3_600_000) {
    throw new DisplayImportError('Intervalo de atualização SIP inválido.');
  }
  if (input.params !== undefined && (!isRecord(input.params) || Object.values(input.params).some((value) => (
    value !== null && typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean'
  )))) {
    throw new DisplayImportError('Parâmetros SQL do Programming inválidos.');
  }
  return {
    enabled: input.enabled,
    sql: input.sql,
    maxRows,
    refreshMode,
    refreshIntervalMs,
    params: input.params === undefined ? {} : { ...input.params },
  };
}

function portableTable(properties: Record<string, unknown>): { items: TableDataItem[]; columns: TableColumnConfig[]; decimals: number | null; style: 'dark' | 'light' | 'striped'; mode: TableMode; samplingIntervalMs: number; maxRowsPerPage: number } {
  if (!Array.isArray(properties.items) || properties.items.length === 0) throw new DisplayImportError('Tabela de Display inválida.');
  const seen = new Set<string>();
  const items = properties.items.map((input) => {
    if (!isRecord(input)) throw new DisplayImportError('Tabela de Display inválida.');
    const binding = portableBinding(input.binding);
    const key = `${binding.dataSourceUid}\u0000${binding.webId ?? binding.serverPath}\u0000${binding.pointName}`;
    if (seen.has(key)) throw new DisplayImportError('Tabela de Display inválida.');
    seen.add(key);
    return { binding, ...(typeof input.path === 'string' ? { path: input.path } : {}), ...(typeof input.description === 'string' ? { description: input.description } : {}), ...(typeof input.engineeringUnit === 'string' ? { engineeringUnit: input.engineeringUnit } : {}), ...(typeof input.pointType === 'string' ? { pointType: input.pointType } : {}), ...(input.nameMode === 'custom' ? { nameMode: 'custom' as const, customName: typeof input.customName === 'string' && input.customName.trim() ? input.customName : binding.pointName } : {}) };
  });
  const fallback = defaultTableColumns();
  const columns = Array.isArray(properties.columns) ? properties.columns.flatMap((input): TableColumnConfig[] => {
    if (!isRecord(input) || typeof input.id !== 'string' || !TABLE_COLUMNS.includes(input.id as typeof TABLE_COLUMNS[number])) return [];
    return [{ id: input.id as typeof TABLE_COLUMNS[number], visible: input.visible !== false, ...(isFiniteNumber(input.width) ? { width: Math.max(60, input.width) } : {}), align: input.align === 'center' || input.align === 'right' ? input.align as TableColumnAlign : 'left', wrapText: input.wrapText !== false }];
  }) : fallback;
  return { items, columns: columns.length > 0 && columns.some((column) => column.visible) ? columns : fallback, decimals: isFiniteNumber(properties.decimals) ? Math.max(0, Math.min(10, properties.decimals)) : null, style: properties.style === 'light' || properties.style === 'striped' ? properties.style : 'dark', mode: properties.mode === 'historical' ? 'historical' : 'normal', samplingIntervalMs: isFiniteNumber(properties.samplingIntervalMs) ? Math.max(1_000, Math.min(86_400_000, properties.samplingIntervalMs)) : 60_000, maxRowsPerPage: isFiniteNumber(properties.maxRowsPerPage) ? Math.max(1, Math.min(1_000, Math.floor(properties.maxRowsPerPage))) : 100 };
}

function normalizeRotation(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value % 360 : 0;
}

function portableLink(properties: Record<string, unknown>): { linkUrl?: string; openInNewTab?: boolean } {
  return typeof properties.linkUrl === 'string' && properties.linkUrl.trim().length > 0
    ? { linkUrl: properties.linkUrl.trim(), ...(properties.openInNewTab === false ? { openInNewTab: false } : {}) }
    : {};
}

function portableBinding(input: unknown): PiPointBinding {
  if (!isRecord(input) || !isNonEmptyString(input.dataSourceUid) || !isNonEmptyString(input.serverPath) || !isNonEmptyString(input.pointName)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  return {
    dataSourceUid: input.dataSourceUid,
    serverPath: input.serverPath,
    pointName: input.pointName,
    ...(isNonEmptyString(input.afElementPath) ? { afElementPath: input.afElementPath } : {}),
    ...(isNonEmptyString(input.webId) ? { webId: input.webId } : {}),
    ...(isNonEmptyString(input.pointType) ? { pointType: input.pointType } : {}),
  };
}

function portableOptionalBinding(input: unknown): { binding?: PiPointBinding } {
  return input === undefined ? {} : { binding: portableBinding(input) };
}

function portableProgrammingQuery(input: unknown): Array<{ name: string; binding: PiPointBinding; unit?: string }> {
  if (!Array.isArray(input)) {
    return [];
  }
  const names = new Set<string>();
  return input.flatMap((item) => {
    if (!isRecord(item) || !isNonEmptyString(item.name) || names.has(item.name)) {
      return [];
    }
    names.add(item.name);
    return [{
      name: item.name,
      binding: portableBinding(item.binding),
      ...(typeof item.unit === 'string' && item.unit.trim() ? { unit: item.unit.trim() } : {}),
    }];
  });
}

function portableTrendSeries(properties: Record<string, unknown>): TrendSeries[] {
  const inputs = Array.isArray(properties.series)
    ? properties.series
    : properties.binding === undefined
      ? []
      : [{ binding: properties.binding }];
  if (inputs.length === 0) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  const unique = new Map<string, TrendSeries>();
  inputs.forEach((input, index) => {
    if (!isRecord(input)) {
      throw new DisplayImportError('Arquivo de Display inválido.');
    }
    const binding = portableBinding(input.binding);
    const key = `${binding.dataSourceUid}\u0000${binding.serverPath}\u0000${binding.pointName}`;
    if (!unique.has(key)) {
      unique.set(key, {
        binding,
        color: typeof input.color === 'string' && input.color.trim().length > 0
          ? input.color
          : trendSeriesColor(index),
        ...(isNonEmptyString(input.calculationId) ? { calculationId: input.calculationId } : {}),
        ...(typeof input.legendLabel === 'string' && input.legendLabel.trim() ? { legendLabel: input.legendLabel } : {}),
        ...(input.primaryScale === true ? { primaryScale: true } : {}),
      });
    }
  });
  return [...unique.values()];
}

function portableTrendVisual(input: unknown): Partial<TrendVisualOptions> | undefined {
  if (!isRecord(input)) {
    return undefined;
  }
  return {
    ...(typeof input.title === 'string' ? { title: input.title } : {}),
    ...(input.showRegression === true ? { showRegression: true } : {}),
    ...(input.hideLegend === true ? { hideLegend: true } : {}),
    ...(input.numberFormat === 'integer' || input.numberFormat === 'oneDecimal' || input.numberFormat === 'twoDecimals' ? { numberFormat: input.numberFormat } : {}),
    ...(input.scaleIntervals === 2 || input.scaleIntervals === 5 || input.scaleIntervals === 10 ? { scaleIntervals: input.scaleIntervals } : {}),
    ...(input.scaleMode === 'individual' || input.scaleMode === 'configurable' ? { scaleMode: input.scaleMode } : {}),
    ...(typeof input.fontFamily === 'string' && input.fontFamily.trim() ? { fontFamily: input.fontFamily } : {}),
    ...(isFiniteNumber(input.fontSize) ? { fontSize: input.fontSize } : {}),
    ...(isFiniteNumber(input.legendWidth) && input.legendWidth >= 100 ? { legendWidth: Math.round(input.legendWidth) } : {}),
  };
}

function portableVisual(input: unknown): ValueVisualOptions {
  if (input !== undefined && !isRecord(input)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  return normalizeValueVisualOptions((input ?? DEFAULT_VALUE_VISUAL_OPTIONS) as Partial<ValueVisualOptions>);
}

function portableScale(input: Record<string, unknown>) {
  for (const key of ['minimum', 'maximum']) {
    if (input[key] !== undefined && !isFiniteNumber(input[key])) {
      throw new DisplayImportError('Arquivo de Display inválido.');
    }
  }
  if (input.decimals !== undefined && input.decimals !== null && !isFiniteNumber(input.decimals)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  return {
    ...normalizeScaleOptions(input),
    ...(input.scaleMode === 'custom' || input.scaleMode === 'database' ? { scaleMode: input.scaleMode } : {}),
  };
}

function portableGauge(input: Record<string, unknown>) {
  return normalizeGaugeOptions({
    ...portableScale(input),
    gaugeStyle: input.gaugeStyle as 'arc' | 'triangle' | 'pointer' | 'line',
    scaleMode: input.scaleMode === 'custom' ? 'custom' : 'database',
    title: typeof input.title === 'string' ? input.title : '',
    labelPosition: input.labelPosition === 'below' ? 'below' : 'above',
    scaleDisplay: input.scaleDisplay === 'endpoints' ? 'endpoints' : 'all',
    showScale: input.showScale !== false,
    gaugeAngle: typeof input.gaugeAngle === 'number' ? input.gaugeAngle : 270,
    gaugeBorderColor: typeof input.gaugeBorderColor === 'string' ? input.gaugeBorderColor : undefined,
    gaugeScaleColor: typeof input.gaugeScaleColor === 'string' ? input.gaugeScaleColor : undefined,
    showUnit: input.showUnit === true,
    showTimestamp: input.showTimestamp === true,
  });
}

function portableMultistate(input: unknown): { multistate?: MultistateConfig } {
  if (input === undefined) {
    return {};
  }
  if (!isRecord(input) || typeof input.enabled !== 'boolean' || !Array.isArray(input.rules)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  const rules = input.rules.map((rule) => portableMultistateRule(rule));
  const config = normalizeMultistateConfig({ enabled: input.enabled, rules });
  return config ? { multistate: config } : {};
}

function portableBackgroundMultistate(input: unknown): { backgroundMultistate?: MultistateConfig } {
  if (input === undefined) {
    return {};
  }
  if (!isRecord(input) || typeof input.enabled !== 'boolean' || !Array.isArray(input.rules)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  const rules = input.rules.map((rule) => portableMultistateRule(rule));
  const config = normalizeMultistateConfig({ enabled: input.enabled, rules });
  return config ? { backgroundMultistate: config } : {};
}

function portableMultistateRule(input: unknown): MultistateRule {
  if (!isRecord(input) || !isNonEmptyString(input.id) || !['lt', 'lte', 'gt', 'gte', 'eq', 'between'].includes(String(input.operator)) || !(isFiniteNumber(input.value) || isNonEmptyString(input.value)) || typeof input.color !== 'string' || (input.color !== 'transparent' && !/^#[0-9a-f]{6}$/i.test(input.color))) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  if (input.operator === 'between' && !isFiniteNumber(input.value2)) {
    throw new DisplayImportError('Arquivo de Display inválido.');
  }
  return {
    id: input.id,
    operator: input.operator as MultistateRule['operator'],
    value: input.value as number | string,
    ...(input.operator === 'between' ? { value2: input.value2 as number } : {}),
    color: input.color,
    ...(isFiniteNumber(input.digitalStateValue) || isNonEmptyString(input.digitalStateValue)
      ? { digitalStateValue: input.digitalStateValue as number | string }
      : {}),
    ...(isNonEmptyString(input.digitalStateName) ? { digitalStateName: input.digitalStateName } : {}),
  };
}

function isGeometry(input: Record<string, unknown>): boolean {
  return isFiniteNumber(input.x) && isFiniteNumber(input.y) && isPositiveFinite(input.width) && isPositiveFinite(input.height);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPositiveFinite(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function portableLocked(properties: unknown): { locked?: boolean } {
  return isRecord(properties) && properties.locked === true ? { locked: true } : {};
}

function portableBarChartItems(properties: unknown): BarChartItem[] {
  if (!isRecord(properties) || !Array.isArray(properties.items) || properties.items.length === 0) {
    throw new DisplayImportError('Gráfico de Barras requer ao menos uma tag válida.');
  }
  return properties.items.map((item) => {
    if (!isRecord(item) || !isRecord(item.binding)) {
      throw new DisplayImportError('Arquivo de Display inválido.');
    }
    const binding = portableBinding(item.binding);
    return {
      binding,
      ...(typeof item.label === 'string' ? { label: item.label } : {}),
      ...(typeof item.description === 'string' ? { description: item.description } : {}),
      ...(typeof item.engineeringUnit === 'string' ? { engineeringUnit: item.engineeringUnit } : {}),
      ...(item.nameMode === 'custom' || item.nameMode === 'default' ? { nameMode: item.nameMode } : {}),
      ...(typeof item.customName === 'string' ? { customName: item.customName } : {}),
    };
  });
}

function portableBarChartVisual(visual: unknown): Partial<BarChartVisualOptions> {
  return normalizeBarChartVisualOptions(isRecord(visual) ? visual as Partial<BarChartVisualOptions> : undefined);
}
