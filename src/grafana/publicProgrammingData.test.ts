import { createProgramming } from '../display/createProgramming';
import { piBindingResultKey, type PiPointBinding } from '../pi/piPointBinding';
import { getPublicProgrammingPoints, type PublicDataFrame } from './publicProgrammingData';

function publicBinding(refId: string): PiPointBinding {
  return { dataSourceUid: 'grafana', serverPath: 'public', pointName: refId };
}

describe('getPublicProgrammingPoints', () => {
  it('normalizes ISO timestamps and keeps historical values under the original alias', () => {
    const binding = publicBinding('PI1');
    const element = createProgramming({
      html: '<span></span>', css: '', javascript: '', lastValue: false,
      query: [{ name: 'LFS_DC1_ST_200', binding, unit: 'mm' }],
    });
    const refIds = { [piBindingResultKey(publicBinding('PI1'))]: 'PI1' };
    const frames: PublicDataFrame[] = [{
      refId: 'PI1',
      fields: [
        { name: 'Time', type: 'time', values: ['2026-11-27T10:00:00.000Z', '2026-11-27T10:30:00.000Z', '2026-11-27T11:00:00.000Z'] },
        { name: 'PI1', type: 'number', config: { unit: 'degC' }, values: [11, 12, 999] },
        { name: 'Good', type: 'boolean', values: [true, true, false] },
      ],
    }];

    const [point] = getPublicProgrammingPoints(element, frames, refIds, {
      from: Date.parse('2026-11-27T10:00:00.000Z'),
      to: Date.parse('2026-11-27T10:45:00.000Z'),
    });

    expect(point).toEqual({
      name: 'LFS_DC1_ST_200',
      value: 12,
      timestamp: '2026-11-27T10:30:00.000Z',
      unit: 'mm',
      samples: [
        { timestamp: Date.parse('2026-11-27T10:00:00.000Z'), value: 11, quality: { good: true } },
        { timestamp: Date.parse('2026-11-27T10:30:00.000Z'), value: 12, quality: { good: true } },
      ],
    });
  });

  it('uses the latest authorized boundary sample for last-value mode and preserves string states', () => {
    const binding = publicBinding('PI2');
    const element = createProgramming({
      html: '<span></span>', css: '', javascript: '', lastValue: true,
      query: [{ name: 'DC1_STATUS', binding }],
    });
    const refIds = { [piBindingResultKey(publicBinding('PI2'))]: 'PI2' };
    const frames: PublicDataFrame[] = [{
      refId: 'PI2',
      fields: [
        { name: 'Time', type: 'time', values: [Date.parse('2026-11-27T09:59:00Z'), Date.parse('2026-11-27T10:01:00Z'), Date.parse('2026-11-27T10:02:00Z')] },
        { name: 'PI2', type: 'string', values: ['Parado', 'Operando', 'Falha'] },
      ],
    }];

    const [point] = getPublicProgrammingPoints(element, frames, refIds, {
      from: Date.parse('2026-11-27T10:00:00Z'),
      to: Date.parse('2026-11-27T10:01:30Z'),
    });

    expect(point.name).toBe('DC1_STATUS');
    expect(point.value).toBe('Operando');
    expect(point.samples).toEqual([{ timestamp: Date.parse('2026-11-27T10:01:00Z'), value: 'Operando' }]);
  });

  it('preserves the last timestamped public limit event before the selected period', () => {
    const binding = publicBinding('PI97');
    const element = createProgramming({
      html: '', css: '', javascript: '', lastValue: false,
      query: [{ name: 'O2_LIM_INF', binding }],
    });
    const refIds = { [piBindingResultKey(binding)]: 'PI97' };
    const frames: PublicDataFrame[] = [{
      refId: 'PI97',
      fields: [
        { name: 'Time', type: 'time', values: [Date.parse('2026-10-28T16:16:38Z'), Date.parse('2026-11-27T12:00:00Z')] },
        { name: 'PI97', type: 'number', values: [710, 720] },
      ],
    }];
    const range = {
      from: Date.parse('2026-11-27T00:00:00Z'),
      to: Date.parse('2026-11-27T11:59:00Z'),
    };

    const [point] = getPublicProgrammingPoints(element, frames, refIds, range, ['PI97']);

    expect(point.value).toBe(710);
    expect(point.samples).toEqual([{
      timestamp: Date.parse('2026-10-28T16:16:38Z'),
      value: 710,
    }]);
    const samples = point.samples ?? [];
    const event = samples.find((sample) => sample.timestamp <= Date.parse('2026-11-27T03:23:26Z'));
    expect(event?.value).toBe(710);
    expect(samples.some((sample) => sample.timestamp > range.to)).toBe(false);
  });

  it('does not add a pre-period sample for an unmapped or non-limit binding', () => {
    const binding = publicBinding('PI8');
    const element = createProgramming({
      html: '', css: '', javascript: '', lastValue: false,
      query: [{ name: 'PROCESS_VALUE', binding }],
    });
    const frames: PublicDataFrame[] = [{
      refId: 'PI8',
      fields: [
        { name: 'Time', type: 'time', values: [Date.parse('2026-10-28T16:16:38Z')] },
        { name: 'PI8', type: 'number', values: [710] },
      ],
    }];
    const refIds = { [piBindingResultKey(binding)]: 'PI8' };

    expect(getPublicProgrammingPoints(element, frames, refIds, {
      from: Date.parse('2026-11-27T00:00:00Z'),
      to: Date.parse('2026-11-27T11:59:00Z'),
    })[0].samples).toEqual([]);
  });

  it('resolves PI DataFrames without refId using their frame or field name', () => {
    const binding = publicBinding('PI4');
    const element = createProgramming({
      html: '', css: '', javascript: '', query: [{ name: 'LFS_DC1_ST_200', binding }],
    });
    const refIds = { [piBindingResultKey(binding)]: 'PI4' };
    const frames: PublicDataFrame[] = [{
      name: 'pims;PI4',
      fields: [
        { name: 'Time', type: 'time', values: ['2026-11-27T10:00:00Z'] },
        { name: 'PI4', type: 'number', values: [25.5] },
      ],
    }];

    expect(getPublicProgrammingPoints(element, frames, refIds, { from: 0, to: Date.parse('2026-11-27T11:00:00Z') })[0].value).toBe(25.5);
  });

  it('keeps missing authorized frames empty rather than converting them to zero', () => {
    const binding = publicBinding('PI3');
    const element = createProgramming({ html: '', css: '', javascript: '', query: [{ name: 'TAG_MISSING', binding }] });
    const refIds = { [piBindingResultKey(publicBinding('PI3'))]: 'PI3' };

    expect(getPublicProgrammingPoints(element, [], refIds, { from: 10, to: 20 })).toEqual([
      { name: 'TAG_MISSING', value: null, samples: [] },
    ]);
  });
});
