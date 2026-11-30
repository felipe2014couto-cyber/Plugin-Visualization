import { getPiPointsCurrentValues, getPiTrendsHistoryForRange, type PiPointValue, type PiPointValueResult, type PiTrendTimeRange } from '../../pi/piDataSource';
import { getBindingKey, type PiPointBinding } from '../../pi/piPointBinding';
import { normalizeSample } from './DataNormalizer';
import type { DataSample, SceneBinding, SceneDataMode } from '../scene/SceneDocument';

export interface HistoricalQueryOptions { at: number; windowMs?: number }

export async function loadPiSamples(bindings: readonly SceneBinding[], mode: SceneDataMode, options?: HistoricalQueryOptions): Promise<Record<string, DataSample>> {
  const linked = bindings.filter((binding): binding is SceneBinding & { source: NonNullable<SceneBinding['source']> } => Boolean(binding.source));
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
        results[binding.field] = normalizeSample({ id: binding.field, value: null, queriedAt, source: 'pi', sourceId: point.dataSourceUid, tagId: getBindingKey(point), error: series?.status === 'error' ? series.error.message : 'Sem amostra histórica' });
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
      results[binding.field] = normalizeSample({ id: binding.field, value: null, queriedAt, source: 'pi', sourceId: point.dataSourceUid, tagId: getBindingKey(point), error: response?.status === 'error' ? response.error.message : 'Sem resposta do Data Source', staleAfterMs: binding.staleAfterMs ?? 60_000 });
      return;
    }
    const value: PiPointValue = response.value;
    results[binding.field] = normalizeSample({ id: binding.field, value: value.value, timestamp: value.timestamp, queriedAt, unit: value.unit ?? binding.source.engineeringUnit, quality: value.quality, source: 'pi', sourceId: point.dataSourceUid, tagId: getBindingKey(point), staleAfterMs: binding.staleAfterMs ?? 60_000 });
  });
  return results;
}
