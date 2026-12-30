import { getPiPointsCurrentValues, getPiTrendsHistoryForRange, type PiPointValue, type PiPointValueResult, type PiTrendTimeRange } from '../../pi/piDataSource';
import { getBindingKey, type PiPointBinding } from '../../pi/piPointBinding';
import { normalizeSample } from './DataNormalizer';
import type { DataReadBinding, DataSample, SceneDataMode } from '../scene/SceneDocument';

export interface HistoricalQueryOptions { at: number; windowMs?: number }

function retryAfterMs(error: unknown, now = Date.now()): number | undefined {
  if (!error || typeof error !== 'object') {return undefined;}
  const record = error as { retryAfterMs?: unknown; retryAfter?: unknown; response?: { headers?: { get?: (name: string) => string | null } } };
  if (typeof record.retryAfterMs === 'number' && Number.isFinite(record.retryAfterMs) && record.retryAfterMs >= 0) {return Math.min(86_400_000, record.retryAfterMs);}
  const raw = record.retryAfter ?? record.response?.headers?.get?.('Retry-After');
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {return Math.min(86_400_000, raw * 1000);}
  if (typeof raw === 'string') {
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds >= 0) {return Math.min(86_400_000, seconds * 1000);}
    const date = Date.parse(raw);
    if (Number.isFinite(date)) {return Math.min(86_400_000, Math.max(0, date - now));}
  }
  return undefined;
}

export async function loadPiSamples(bindings: readonly DataReadBinding[], mode: SceneDataMode, options?: HistoricalQueryOptions): Promise<Record<string, DataSample>> {
  const linked = bindings.filter((binding): binding is DataReadBinding & { source: NonNullable<DataReadBinding['source']> } => Boolean(binding.source));
  const pointBindings: PiPointBinding[] = linked.map((binding) => ({
    dataSourceUid: binding.source.dataSourceUid,
    serverPath: binding.source.serverPath,
    pointName: binding.source.pointName,
    ...(binding.source.webId ? { webId: binding.source.webId } : {}),
    ...(binding.source.pointType ? { pointType: binding.source.pointType } : {}),
  }));
  const unique = Array.from(new Map(pointBindings.map((binding) => [getBindingKey(binding), binding])).values());
  const results: Record<string, DataSample> = {};
  const queriedAt = new Date().toISOString();
  if (mode === 'historical') {
    if (!options || !Number.isFinite(options.at)) {throw new Error('Selecione um instante histórico válido.');}
    const windowMs = Math.max(60_000, options.windowMs ?? 10 * 60_000);
    const range: PiTrendTimeRange = { from: options.at - windowMs / 2, to: options.at + windowMs / 2 };
    const history = await getPiTrendsHistoryForRange(unique, range, { maxDataPoints: 100 });
    for (const binding of linked) {
      const point = pointBindings[linked.indexOf(binding)];
      const series = history[getBindingKey(point)];
      if (!series || series.status !== 'success') {
        const error = series?.status === 'error' ? series.error : undefined;
        results[binding.field] = { ...normalizeSample({ id: binding.field, value: null, queriedAt, source: 'pi', sourceId: point.dataSourceUid, tagId: getBindingKey(point), error: error?.message ?? 'Sem amostra histórica' }), ...(error && retryAfterMs(error) !== undefined ? { retryAfterMs: retryAfterMs(error) } : {}) };
        continue;
      }
      const candidates = [
        ...series.series.points.map((sample) => ({ time: sample.time, value: sample.value })),
        ...(series.series.states ?? []).map((sample) => ({ time: sample.time, value: sample.value })),
      ];
      const sample = candidates.reduce<typeof candidates[number] | undefined>((nearest, item) => !nearest || Math.abs(item.time - options.at) < Math.abs(nearest.time - options.at) ? item : nearest, undefined);
      results[binding.field] = normalizeSample({ id: binding.field, value: sample?.value, timestamp: sample ? new Date(sample.time).toISOString() : undefined, queriedAt, unit: binding.source.engineeringUnit, source: 'pi', sourceId: point.dataSourceUid, tagId: getBindingKey(point), staleAfterMs: binding.staleAfterMs ?? windowMs, now: options.at });
    }
    return results;
  }
  const current = await getPiPointsCurrentValues(unique);
  linked.forEach((binding, index) => {
    const point = pointBindings[index];
    const response: PiPointValueResult | undefined = current[getBindingKey(point)];
    if (!response || response.status === 'error') {
      const error = response?.status === 'error' ? response.error : undefined;
      results[binding.field] = { ...normalizeSample({ id: binding.field, value: null, queriedAt, source: 'pi', sourceId: point.dataSourceUid, tagId: getBindingKey(point), error: error?.message ?? 'Sem resposta do Data Source', staleAfterMs: binding.staleAfterMs ?? 60_000 }), ...(error && retryAfterMs(error) !== undefined ? { retryAfterMs: retryAfterMs(error) } : {}) };
      return;
    }
    const value: PiPointValue = response.value;
    results[binding.field] = normalizeSample({ id: binding.field, value: value.value, timestamp: value.timestamp, queriedAt, unit: value.unit ?? binding.source.engineeringUnit, quality: value.quality, source: 'pi', sourceId: point.dataSourceUid, tagId: getBindingKey(point), staleAfterMs: binding.staleAfterMs ?? 60_000 });
  });
  return results;
}
