import type { PiPointValue, PiTrendSeriesResult } from '../../pi/piDataSource';
import type { DisplayTimeRange } from '../../time/timeRange';
import type { ValueRuntimeState } from './valueRuntime';

/** Resolves the last PI sample at or before the display's selected end time. */
export function valueAtDisplayEnd(
  state: PiTrendSeriesResult | undefined,
  range: DisplayTimeRange | undefined,
): ValueRuntimeState {
  if (!state) {
    return { status: 'loading' };
  }
  if (state.status === 'error') {
    return { status: 'error' };
  }
  if (!range || !Number.isFinite(range.to)) {
    return { status: 'error' };
  }

  const samples: Array<{ time: number; value: unknown }> = [
    ...state.series.points.map(({ time, value }) => ({ time, value })),
    ...(state.series.states ?? []).map(({ time, value }) => ({ time, value })),
  ];
  const sample = samples
    .filter(({ time }) => Number.isFinite(time) && time <= range.to)
    .sort((left, right) => right.time - left.time)[0];
  const result: PiPointValue = {
    value: sample?.value,
    timestamp: new Date(sample?.time ?? range.to).toISOString(),
    ...(state.series.unit ? { unit: state.series.unit } : {}),
  };
  return { status: 'success', result };
}
