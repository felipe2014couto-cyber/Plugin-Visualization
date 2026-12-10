import { FieldType } from '@grafana/data';
import type { ProgrammingPiPointContext } from './ProgrammingTypes';

export const BUSINESS_CHARTS_PLUGIN_ID = 'volkovlabs-echarts-panel';

export interface BusinessChartsSipData {
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

type ChartValue = string | number | boolean | null;
type ChartField = { name: string; type: FieldType; values: ChartValue[] };

function fieldType(values: ChartValue[]): FieldType {
  const value = values.find((item) => item !== null);
  if (typeof value === 'number') {
    return FieldType.number;
  }
  return typeof value === 'boolean' ? FieldType.boolean : FieldType.string;
}

function chartValue(value: unknown): ChartValue {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  return typeof value === 'string' || typeof value === 'boolean' ? value : null;
}

export function createBusinessChartsFrames(points: readonly ProgrammingPiPointContext[], sip?: BusinessChartsSipData) {
  const frames = points.map((point) => {
    const timestamps = point.samples?.length ? point.samples.map((sample) => sample.timestamp) : [];
    const values = point.samples?.length ? point.samples.map((sample) => chartValue(sample.value)) : [chartValue(point.value)];
    if (!timestamps.length && point.timestamp) {
      const timestamp = Date.parse(point.timestamp);
      if (Number.isFinite(timestamp)) {
        timestamps.push(timestamp);
      }
    }
    const fields: ChartField[] = [{ name: point.name, type: fieldType(values), values }];
    if (timestamps.length) {
      fields.unshift({ name: 'Time', type: FieldType.time, values: timestamps });
    }
    return { name: point.name, fields };
  });

  if (sip?.columns.length) {
    frames.push({
      name: 'SIP',
      fields: sip.columns.map((name) => {
        const values = sip.rows.map((row) => chartValue(row[name]));
        return { name, type: fieldType(values), values };
      }),
    });
  }
  return frames;
}

export const DEFAULT_BUSINESS_CHART_FUNCTION = `const frames = context.panel.data.series;
const useTime = frames.length > 0 && frames.every(frame => frame.fields.some(field => field.type === 'time'));
const series = frames.flatMap(frame => {
  const time = frame.fields.find(field => field.type === 'time');
  return frame.fields.filter(field => field.type === 'number').map(field => ({
    name: field.name,
    type: 'line',
    data: field.values.map((value, index) => useTime ? [time.values[index], value] : [index + 1, value]),
  }));
});

return {
  tooltip: { trigger: 'axis' },
  legend: { bottom: 0 },
  grid: { bottom: 55, containLabel: true },
  xAxis: { type: useTime ? 'time' : 'category' },
  yAxis: { type: 'value' },
  series,
};`;
