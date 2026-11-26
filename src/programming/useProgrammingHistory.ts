import { useEffect, useRef, useState } from 'react';
import { getPiTrendsRecordedHistoryForRange, type PiHistoricalValue, type PiTrendSeriesResult } from '../pi/piDataSource';
import { piBindingResultKey } from '../pi/piPointBinding';
import type { ProgrammingPiPointContext, ProgrammingQueryReference } from './ProgrammingTypes';

const EMPTY_HISTORY: Record<string, PiTrendSeriesResult> = {};
const LIMIT_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

function isLimit({ name, binding }: ProgrammingQueryReference): boolean {
  const suffix = /_LIM_(INF|SUP)$/i;
  return suffix.test(name) || suffix.test(binding.pointName);
}

function validSamples(samples: readonly PiHistoricalValue[], to: number, limit: boolean) {
  return samples.flatMap(({ timestamp, value, quality }) => {
    if (!Number.isFinite(timestamp) || timestamp > to || quality?.good === false) return [];
    if (!limit) {
      return (typeof value === 'number' ? Number.isFinite(value) : value.trim().length > 0)
        ? [{ timestamp, value }] : [];
    }
    const numeric = typeof value === 'string' && value.trim() ? Number(value.trim().replace(',', '.')) : value;
    return typeof numeric === 'number' && Number.isFinite(numeric) && numeric > -999
      ? [{ timestamp, value: numeric }]
      : [];
  });
}

interface HistoryResult {
  key: string;
  queryKey: string;
  from: number;
  to: number;
  points: ProgrammingPiPointContext[];
}

export function useProgrammingHistory(
  query: readonly ProgrammingQueryReference[],
  from: number | undefined,
  to: number | undefined,
  lastValue: boolean,
  refreshKey?: string | number,
) {
  const [result, setResult] = useState<HistoryResult>();
  const [failedKey, setFailedKey] = useState<string>();
  const cache = useRef<HistoryResult>();
  const queryKey = JSON.stringify([query, lastValue]);
  const key = JSON.stringify([queryKey, from, to, refreshKey]);
  const enabled = from !== undefined && to !== undefined && from < to && query.length > 0;

  useEffect(() => {
    if (!enabled || from === undefined || to === undefined) {
      return;
    }
    let active = true;
    const previous = cache.current;
    const overlap = previous?.queryKey === queryKey && from >= previous.from && from < previous.to && to > previous.to
      ? previous
      : undefined;
    const useLatest = (item: ProgrammingQueryReference) => lastValue || isLimit(item);
    const measurements = query.filter((item) => !useLatest(item)).map(({ binding }) => binding);
    const latestQueries = query.filter(useLatest);
    const latestBindings = latestQueries.map(({ binding }) => binding);
    const range = { from: overlap?.to ?? from, to };
    Promise.all([
      measurements.length ? getPiTrendsRecordedHistoryForRange(measurements, range) : EMPTY_HISTORY,
      latestBindings.length ? getPiTrendsRecordedHistoryForRange(latestBindings, range, { includeOutside: true }) : EMPTY_HISTORY,
    ])
      .then(async ([results, latestResults]) => {
        if (!active) return;
        const missingLatest = latestQueries.filter((item) => {
          const key = piBindingResultKey(item.binding);
          const series = latestResults[key];
          const limit = isLimit(item);
          if (series?.status === 'success' && validSamples(series.series.historicalValues ?? [], to, limit).length) return false;
          return !query.some((entry, index) => useLatest(entry) && piBindingResultKey(entry.binding) === key
            && validSamples(overlap?.points[index]?.samples ?? [], to, limit).length);
        }).map(({ binding }) => binding);
        const fallback = missingLatest.length
          ? await getPiTrendsRecordedHistoryForRange(missingLatest, { from: from - LIMIT_LOOKBACK_MS, to }, { includeOutside: true })
          : EMPTY_HISTORY;
        if (!active) return;
        const points = query.map(({ name, binding, unit }, index) => {
          const key = piBindingResultKey(binding);
          const limit = isLimit(query[index]);
          const latestOnly = useLatest(query[index]);
          const series = latestOnly ? latestResults[key] : results[key];
          const archived = fallback[key];
          if (!latestOnly && series?.status !== 'success') {
            throw new Error('Falha ao atualizar o histórico PI.');
          }
          const collected = [
            ...(overlap?.points[index]?.samples ?? []),
            ...(series?.status === 'success' ? series.series.historicalValues ?? [] : []),
            ...(latestOnly && archived?.status === 'success' ? archived.series.historicalValues ?? [] : []),
          ];
          const candidates = latestOnly ? validSamples(collected, to, limit) : collected.filter(({ timestamp }) => timestamp >= from && timestamp <= to);
          const merged = new Map(candidates.map((sample) => [sample.timestamp, sample]));
          const samples = [...merged.values()].sort((a, b) => a.timestamp - b.timestamp).slice(latestOnly ? -1 : -360);
          const latest = samples[samples.length - 1];
          return {
            name,
            unit,
            value: latest?.value ?? null,
            timestamp: latest ? new Date(latest.timestamp).toISOString() : undefined,
            samples,
          };
        });
        const next = { key, queryKey, from, to, points };
        cache.current = next;
        setResult(next);
        setFailedKey(undefined);
      })
      .catch(() => {
        if (active) {
          setFailedKey(key);
        }
      });
    return () => { active = false; };
  }, [query, from, to, enabled, key, queryKey, lastValue]);

  const available = enabled && result?.queryKey === queryKey ? result.points : undefined;
  const status = !enabled || result?.key === key ? undefined
    : failedKey === key ? (available ? 'Falha na consulta. Exibindo os dados anteriores.' : 'Falha na consulta PI.')
    : available ? undefined : 'Consultando dados…';

  return { points: available, status };
}
