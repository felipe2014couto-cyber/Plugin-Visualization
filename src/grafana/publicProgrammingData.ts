import { piBindingResultKey, type PiPointBinding } from '../pi/piPointBinding';
import type { ProgrammingElement } from '../display/createProgramming';
import type { ProgrammingPiPointContext } from '../programming/ProgrammingTypes';
import type { PiPointValueResult, PiTrendSeriesResult } from '../pi/piDataSource';

export interface PublicDataField {
  name: string;
  type?: string;
  config?: { unit?: string };
  values: unknown[] | { get?: (index: number) => unknown; toArray?: () => unknown[]; length?: number };
}

export interface PublicDataFrame {
  refId?: string;
  name?: string;
  fields: PublicDataField[];
  length?: number;
}

export interface PublicDisplayRange {
  from: number;
  to: number;
}

function readValues(field: PublicDataField): unknown[] {
  const values = field.values;
  if (Array.isArray(values)) return values;
  if (typeof values.toArray === 'function') return values.toArray();
  if (typeof values.get !== 'function') return [];
  const length = typeof values.length === 'number' ? values.length : 0;
  return Array.from({ length }, (_, index) => values.get?.(index));
}

function normalizeTimestamp(value: unknown): number | undefined {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function isQualityField(name: string): boolean {
  return ['good', 'questionable', 'substituted', 'annotated', 'quality'].includes(name.toLocaleLowerCase());
}

function readQuality(fields: PublicDataField[], rowIndex: number): Record<string, unknown> | undefined {
  const entries = fields.flatMap((field) => {
    if (!isQualityField(field.name)) return [];
    const value = readValues(field)[rowIndex];
    return value === undefined || value === null ? [] : [[field.name.toLocaleLowerCase(), value] as const];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function isAcceptedValue(value: unknown): value is number | string {
  return (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.trim().length > 0);
}

function publicRefId(binding: PiPointBinding, refIds: Record<string, string>): string | undefined {
  return refIds[piBindingResultKey(binding)];
}

function framesForPublicBinding(
  binding: PiPointBinding,
  frames: readonly PublicDataFrame[],
  refIds: Record<string, string>,
): PublicDataFrame[] {
  const refId = publicRefId(binding, refIds);
  if (!refId) return [];
  const exact = frames.filter((frame) => frame.refId === refId);
  if (exact.length) return exact;

  const pointName = binding.pointName.toLocaleLowerCase();
  const named = frames.filter((frame) => {
    const frameName = (frame.name ?? '').toLocaleLowerCase();
    return frameName === pointName || frameName.endsWith(`;${pointName}`)
      || frame.fields.some((field) => field.name.toLocaleLowerCase() === pointName);
  });
  if (named.length) return named;

  // Some PI datasource responses omit refId. Grafana preserves query target
  // order in that case; use it only when frame and unique-target counts match.
  const orderedRefIds = [...new Set(Object.values(refIds))];
  const index = orderedRefIds.indexOf(refId);
  return index >= 0 && frames.length === orderedRefIds.length ? [frames[index]] : [];
}

function readPublicSamples(
  binding: PiPointBinding,
  frames: readonly PublicDataFrame[],
  refIds: Record<string, string>,
  to: number,
) {
  const samplesByTimestamp = new Map<number, { timestamp: number; value: number | string; quality?: Record<string, unknown> }>();
  let unit: string | undefined;
  for (const frame of framesForPublicBinding(binding, frames, refIds)) {
    const timeField = frame.fields.find((field) => field.type?.toLocaleLowerCase() === 'time' || field.name.toLocaleLowerCase() === 'time');
    const valueField = frame.fields.find((field) => field.name.toLocaleLowerCase() === binding.pointName.toLocaleLowerCase())
      ?? frame.fields.find((field) => {
        if (field === timeField || isQualityField(field.name)) return false;
        const type = field.type?.toLocaleLowerCase();
        return type === 'number' || type === 'string' || type === undefined;
      });
    if (!timeField || !valueField) continue;
    unit ??= valueField.config?.unit;
    const times = readValues(timeField);
    const values = readValues(valueField);
    const length = Math.min(times.length, values.length);
    for (let index = 0; index < length; index += 1) {
      const timestamp = normalizeTimestamp(times[index]);
      const value = values[index];
      if (timestamp === undefined || timestamp > to || !isAcceptedValue(value)) continue;
      const quality = readQuality(frame.fields, index);
      if (quality?.good === false) continue;
      samplesByTimestamp.set(timestamp, { timestamp, value, ...(quality ? { quality } : {}) });
    }
  }
  return {
    samples: [...samplesByTimestamp.values()].sort((left, right) => left.timestamp - right.timestamp),
    unit,
  };
}

export function getPublicPiTrendResults(
  bindings: readonly PiPointBinding[],
  frames: readonly PublicDataFrame[],
  refIds: Record<string, string>,
  range: PublicDisplayRange,
): Record<string, PiTrendSeriesResult> {
  return Object.fromEntries(bindings.map((binding) => {
    const key = piBindingResultKey(binding);
    const { samples } = readPublicSamples(binding, frames, refIds, range.to);
    const inRange = samples.filter((sample) => sample.timestamp >= range.from);
    return [key, {
      status: 'success' as const,
      series: {
        pointName: binding.pointName,
        points: inRange.flatMap(({ timestamp, value }) => typeof value === 'number' ? [{ time: timestamp, value }] : []),
        states: inRange.flatMap(({ timestamp, value }) => typeof value === 'string' ? [{ time: timestamp, value }] : []),
        historicalValues: inRange.map(({ timestamp, value, quality }) => ({ timestamp, value, ...(quality ? { quality } : {}) })),
      },
    }];
  }));
}

export function getPublicPiPointValues(
  bindings: readonly PiPointBinding[],
  frames: readonly PublicDataFrame[],
  refIds: Record<string, string>,
  range: PublicDisplayRange,
): Record<string, PiPointValueResult> {
  return Object.fromEntries(bindings.map((binding) => {
    const key = piBindingResultKey(binding);
    const { samples, unit } = readPublicSamples(binding, frames, refIds, range.to);
    const latest = samples[samples.length - 1];
    return [key, latest
      ? { status: 'success' as const, value: { value: latest.value, timestamp: new Date(latest.timestamp).toISOString(), ...(unit ? { unit } : {}), ...(latest.quality ? { quality: latest.quality } : {}) } }
      : { status: 'error' as const, error: new Error('A consulta pública não retornou valores para este ponto.') }];
  }));
}

/**
 * Converts only frames explicitly mapped by the public dashboard into the
 * Programming context. It never calls the datasource and keeps user aliases.
 */
export function getPublicProgrammingPoints(
  element: ProgrammingElement,
  frames: readonly PublicDataFrame[],
  refIds: Record<string, string>,
  range: PublicDisplayRange,
  limitRefIds: readonly string[] = [],
): ProgrammingPiPointContext[] {
  return element.properties.query.map(({ name, binding, unit }) => {
    const { samples: allSamples, unit: frameUnit } = readPublicSamples(binding, frames, refIds, range.to);
    const inRange = allSamples.filter((sample) => sample.timestamp >= range.from);
    const refId = publicRefId(binding, refIds);
    const isLimitSnapshot = refId !== undefined && limitRefIds.includes(refId);
    const precedingLimitSample = isLimitSnapshot
      ? allSamples.filter((sample) => sample.timestamp < range.from).slice(-1)
      : [];
    // Public limit targets may be snapshots because GPA's recorded Outside
    // query fails for this PI source. Keep the timestamped snapshot immediately
    // before the selected interval so Programming can apply it only to records
    // at or after that event. Never turn it into an untimestamped current limit.
    const selectedSamples = element.properties.lastValue === false
      ? [...precedingLimitSample, ...inRange]
      : allSamples.slice(-1);
    const latest = allSamples[allSamples.length - 1];
    return {
      name,
      value: latest?.value ?? null,
      ...(latest ? { timestamp: new Date(latest.timestamp).toISOString() } : {}),
      ...(unit ?? frameUnit ? { unit: unit ?? frameUnit } : {}),
      samples: selectedSamples,
    };
  });
}
