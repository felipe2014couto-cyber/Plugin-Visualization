import type { DataQuality, DataSample } from '../scene/SceneDocument';

export function normalizeSample(input: {
  id: string; value: unknown; timestamp?: string; queriedAt?: string; unit?: string;
  quality?: Record<string, unknown>; source: DataSample['source']; sourceId?: string; tagId?: string;
  error?: string; staleAfterMs?: number; now?: number;
}): DataSample {
  const now = input.now ?? Date.now();
  const value = input.value === null || input.value === undefined
    || typeof input.value === 'number' || typeof input.value === 'string' || typeof input.value === 'boolean'
    ? input.value ?? null : String(input.value);
  const timestamp = input.timestamp && Number.isFinite(Date.parse(input.timestamp)) ? new Date(input.timestamp).toISOString() : null;
  const qualityFlag = input.quality?.good;
  const quality: DataQuality = qualityFlag === false ? 'bad'
    : qualityFlag === true ? 'good'
      : input.quality?.questionable === true || input.quality?.substituted === true ? 'uncertain' : 'unknown';
  const age = timestamp ? now - Date.parse(timestamp) : Infinity;
  const updateState: DataSample['updateState'] = input.error ? 'error'
    : value === null ? 'no-data'
      : timestamp && input.staleAfterMs !== undefined && age > input.staleAfterMs ? 'stale' : 'current';
  const valueType: DataSample['valueType'] = value === null ? 'null' : typeof value as 'number' | 'string' | 'boolean';
  return {
    id: input.id, value, valueType, timestamp, queriedAt: input.queriedAt ?? new Date(now).toISOString(),
    contextTimestamp: new Date(now).toISOString(),
    quality, updateState, source: input.source, ...(input.unit ? { unit: input.unit } : {}),
    ...(input.sourceId ? { sourceId: input.sourceId } : {}), ...(input.tagId ? { tagId: input.tagId } : {}),
    originalValue: input.value, ...(input.error ? { error: input.error } : {}),
  };
}

export function valueToDisplayText(sample: DataSample | undefined, decimals = 2): string {
  if (!sample || sample.updateState !== 'current' || sample.value === null) {return sample?.updateState === 'error' ? 'Falha de comunicação' : 'Sem dados';}
  const value = typeof sample.value === 'number' ? sample.value.toFixed(Math.max(0, Math.min(6, decimals))) : String(sample.value);
  return `${value}${sample.unit ? ` ${sample.unit}` : ''}`;
}
