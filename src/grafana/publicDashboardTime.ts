import { formatAbsoluteTime } from '../time/timeRange';
import type { DisplayTimeSelection } from '../time/timeRange';

export function grafanaTimeRangeExpression(expression: string, timestamp: number): string {
  if (expression === '*') return 'now';
  const relative = /^\*([+-])([1-9]\d*(?:\.\d+)?(?:ms|s|m|h|d|w|mo))$/.exec(expression);
  if (relative) return `now${relative[1]}${relative[2].replace(/mo$/, 'M')}`;
  return String(Math.round(timestamp));
}

export function displayTimeExpression(raw: unknown, timestamp: number): string {
  if (typeof raw !== 'string') return formatAbsoluteTime(timestamp);
  if (raw === 'now') return '*';
  if (/^now[+-]\d+(?:\.\d+)?(?:ms|s|m|h|d|w|M)$/.test(raw)) {
    return raw.replace(/^now/, '*').replace(/M$/, 'mo');
  }
  return formatAbsoluteTime(timestamp);
}

export function getGrafanaTimeQuery(selection: DisplayTimeSelection): { from: string; to: string } {
  return {
    from: grafanaTimeRangeExpression(selection.startExpression, selection.range.from),
    to: grafanaTimeRangeExpression(selection.endExpression, selection.range.to),
  };
}

export function updateTimeRangeOrRefresh(
  selection: DisplayTimeSelection,
  currentSearch: URLSearchParams,
  updateQuery: (query: { from: string; to: string }) => void,
  refresh: () => void,
): void {
  const query = getGrafanaTimeQuery(selection);
  if (currentSearch.get('from') === query.from && currentSearch.get('to') === query.to) {
    refresh();
    return;
  }
  updateQuery(query);
}
