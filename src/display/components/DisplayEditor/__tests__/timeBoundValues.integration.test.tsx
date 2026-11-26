import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { createDisplayDocument, createValue } from '../../../index';
import type { DisplayTimeRange } from '../../../../time/timeRange';
import type { PiPointBinding } from '../../../../pi/piPointBinding';
import type { PiPointValueResult, PiTrendSeriesResult } from '../../../../pi/piDataSource';
import { DisplaySurface } from '../DisplaySurface';

const binding: PiPointBinding = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'SINUSOID', webId: 'webid' };
const currentValues = jest.fn(async (): Promise<Record<string, PiPointValueResult>> => ({
  'ds\u0000pims\u0000SINUSOID': { status: 'success', value: { value: 75.3 } },
}));

function makeHistoryLoader(valueForRange: (range: DisplayTimeRange) => number) {
  return jest.fn(async (_bindings: readonly PiPointBinding[], range: DisplayTimeRange): Promise<Record<string, PiTrendSeriesResult>> => ({
    'ds\u0000pims\u0000SINUSOID': {
      status: 'success',
      series: { pointName: 'SINUSOID', points: [{ time: range.to, value: valueForRange(range) }] },
    },
  }));
}

function renderSurface(range: DisplayTimeRange, loader: ReturnType<typeof makeHistoryLoader>, timeRangeIsLive = false) {
  const document = createDisplayDocument({ name: 'Snapshot' });
  document.surface.width = 600;
  document.surface.height = 400;
  document.elements = [createValue({ id: 'kpi', binding, x: 0, y: 0, width: 180, height: 60 })];
  const props = {
    document,
    editable: false,
    selectedElementId: null,
    selectedElementIds: [],
    onSelect: jest.fn(),
    onSelectMany: jest.fn(),
    onStartDrag: jest.fn(),
    onStartResize: jest.fn(),
    onPointerMove: jest.fn(),
    onPointerEnd: jest.fn(),
    loadValues: currentValues,
    loadHistoricalValues: loader,
    trendTimeRange: range,
    timeRangeIsLive,
  };
  return { view: render(<DisplaySurface {...props} />), props };
}

describe('DisplaySurface time-bound scalar values', () => {
  beforeEach(() => currentValues.mockClear());

  it('loads the interpolated value at the global end time and refreshes on navigation', async () => {
    const loader = makeHistoryLoader((range) => range.to < 2_000_000 ? 38.54 : 51.25);
    const firstRange = { from: 1_000_000, to: 1_500_000 };
    const { view, props } = renderSurface(firstRange, loader);

    await waitFor(() => expect(screen.getByText('38.54')).toBeInTheDocument());
    expect(loader).toHaveBeenCalledWith([binding], { from: 1_499_000, to: 1_500_000 }, { maxDataPoints: 2 });
    expect(currentValues).not.toHaveBeenCalled();

    const nextRange = { from: 1_500_000, to: 2_500_000 };
    view.rerender(<DisplaySurface {...props} trendTimeRange={nextRange} />);
    await waitFor(() => expect(loader).toHaveBeenLastCalledWith([binding], { from: 2_499_000, to: 2_500_000 }, { maxDataPoints: 2 }));
    await waitFor(() => expect(screen.getByText('51.25')).toBeInTheDocument());
  });

  it('uses the live current value in Agora mode', async () => {
    const loader = makeHistoryLoader(() => 38.54);
    renderSurface({ from: 1_000_000, to: 2_000_000 }, loader, true);

    await waitFor(() => expect(currentValues).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('75.3')).toBeInTheDocument());
    expect(loader).not.toHaveBeenCalled();
  });
});
