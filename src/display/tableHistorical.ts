import type { PiPointBinding } from '../pi/piPointBinding';
import type { PiTrendSeriesResult } from '../pi/piDataSource';

export interface HistoricalTableRow { timestamp: number; values: Array<number | string | undefined>; }

export function historicalTableRows(items: ReadonlyArray<{ binding: PiPointBinding }>, results: Readonly<Record<string, PiTrendSeriesResult>>): HistoricalTableRow[] {
  const byTimestamp = new Map<number, Array<number | string | undefined>>();
  items.forEach((item, index) => {
    const result = results[tableBindingKey(item.binding)];
    if (result?.status !== 'success') {
      return;
    }
    for (const point of result.series.points) {
      const values = byTimestamp.get(point.time) ?? new Array(items.length);
      values[index] = point.value;
      byTimestamp.set(point.time, values);
    }
    for (const point of result.series.states ?? []) {
      const values = byTimestamp.get(point.time) ?? new Array(items.length);
      values[index] = point.value;
      byTimestamp.set(point.time, values);
    }
  });
  return [...byTimestamp].sort(([a], [b]) => a - b).map(([timestamp, values]) => ({ timestamp, values }));
}

export function tableBindingKey(binding: PiPointBinding): string {
  return `${binding.dataSourceUid}\u0000${binding.serverPath}\u0000${binding.pointName}`;
}

export function historicalPageRange(total: number, page: number, pageSize: number): { start: number; end: number; pageCount: number } {
  const pageCount = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const safePage = Math.max(0, Math.min(pageCount - 1, page));
  return { start: total === 0 ? 0 : safePage * pageSize + 1, end: Math.min(total, (safePage + 1) * pageSize), pageCount };
}
