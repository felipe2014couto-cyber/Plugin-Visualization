import { valueAtDisplayEnd } from '../timeBoundValue';

describe('valueAtDisplayEnd', () => {
  it('uses the last numeric sample at or before the selected end time', () => {
    expect(valueAtDisplayEnd({
      status: 'success',
      series: {
        pointName: 'SINUSOID',
        points: [
          { time: 1_000, value: 12 },
          { time: 2_000, value: 38.54 },
          { time: 3_000, value: 75.3 },
        ],
      },
    }, { from: 1_000, to: 2_500 })).toEqual({
      status: 'success',
      result: { value: 38.54, timestamp: new Date(2_000).toISOString() },
    });
  });

  it('resolves digital values and preserves loading and error states', () => {
    expect(valueAtDisplayEnd({
      status: 'success',
      series: { pointName: 'STATE', points: [], states: [{ time: 2_000, value: 'Running' }] },
    }, { from: 1_000, to: 2_000 }).result?.value).toBe('Running');
    expect(valueAtDisplayEnd(undefined, { from: 1_000, to: 2_000 })).toEqual({ status: 'loading' });
    expect(valueAtDisplayEnd({ status: 'error', error: new Error('PI indisponível') }, { from: 1_000, to: 2_000 })).toEqual({ status: 'error' });
  });
});
