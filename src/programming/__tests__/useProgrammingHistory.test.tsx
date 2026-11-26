import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { getPiTrendsRecordedHistoryForRange, type PiTrendSeriesResult } from '../../pi/piDataSource';
import { piBindingResultKey } from '../../pi/piPointBinding';
import { useProgrammingHistory } from '../useProgrammingHistory';

jest.mock('../../pi/piDataSource', () => ({ getPiTrendsRecordedHistoryForRange: jest.fn() }));

const load = getPiTrendsRecordedHistoryForRange as jest.MockedFunction<typeof getPiTrendsRecordedHistoryForRange>;
const binding = { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'tag' };
const query = [{ name: 'tag', binding }];

function History({ from, to, refresh }: { from: number; to: number; refresh?: number }) {
  const { points, status } = useProgrammingHistory(query, from, to, false, refresh);
  return <div><output>{points?.[0]?.samples?.map((sample) => sample.value).join(',')}</output><span>{status}</span></div>;
}

function history(...timestamps: number[]): Record<string, PiTrendSeriesResult> {
  return {
    [piBindingResultKey(binding)]: {
      status: 'success',
      series: { pointName: 'tag', points: [], historicalValues: timestamps.map((timestamp) => ({ timestamp, value: timestamp })) },
    },
  };
}

it('conserva as linhas durante a consulta, combina a janela móvel e recarrega quando o período não se sobrepõe', async () => {
  load.mockResolvedValueOnce(history(2, 8)).mockResolvedValueOnce(history(12)).mockRejectedValueOnce(new Error('PI')).mockResolvedValueOnce(history(33));
  const { rerender } = render(<History from={0} to={10} />);
  expect(await screen.findByText('2,8')).toBeInTheDocument();

  rerender(<History from={5} to={15} />);
  expect(screen.getByText('2,8')).toBeInTheDocument();
  expect(screen.queryByText('Atualizando dados…')).not.toBeInTheDocument();
  expect(load).toHaveBeenLastCalledWith([binding], { from: 10, to: 15 });
  expect(await screen.findByText('8,12')).toBeInTheDocument();

  await act(async () => rerender(<History from={5} to={15} refresh={1} />));
  expect(screen.getByText('8,12')).toBeInTheDocument();
  expect(screen.getByText('Falha na consulta. Exibindo os dados anteriores.')).toBeInTheDocument();

  rerender(<History from={30} to={40} />);
  expect(screen.getByText('8,12')).toBeInTheDocument();
  expect(load).toHaveBeenLastCalledWith([binding], { from: 30, to: 40 });
  expect(await screen.findByText('33')).toBeInTheDocument();
});

it('recupera o limite válido anterior quando a fronteira contém uma sentinela', async () => {
  const limit = { ...binding, pointName: 'tag_LIM_SUP' };
  const limitQuery = [{ name: limit.pointName, binding: limit }];
  const result = (historicalValues: Array<{ timestamp: number; value: number }>): Record<string, PiTrendSeriesResult> => ({
    [piBindingResultKey(limit)]: { status: 'success', series: { pointName: limit.pointName, points: [], historicalValues } },
  });
  load.mockClear()
    .mockResolvedValueOnce(result([{ timestamp: 8, value: -999 }, { timestamp: 21, value: 40 }]))
    .mockResolvedValueOnce(result([{ timestamp: 3, value: 12 }, { timestamp: 6, value: 14 }]));
  function Limit() {
    const { points } = useProgrammingHistory(limitQuery, 10, 20, false);
    return <output>{points?.[0]?.value as number}</output>;
  }
  render(<Limit />);
  expect(await screen.findByText('14')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
  expect(load).toHaveBeenNthCalledWith(1, [limit], { from: 10, to: 20 }, { includeOutside: true });
  expect(load).toHaveBeenNthCalledWith(2, [limit], { from: 10 - 30 * 86400000, to: 20 }, { includeOutside: true });
});

it('em Último valor usa a última amostra boa inclusive antes da janela', async () => {
  load.mockClear().mockResolvedValueOnce({
    [piBindingResultKey(binding)]: {
      status: 'success',
      series: { pointName: 'tag', points: [], historicalValues: [
        { timestamp: 8, value: 'Operando', quality: { good: true } },
        { timestamp: 12, value: 'Inválido', quality: { good: false } },
        { timestamp: 21, value: 'Futuro' },
      ] },
    },
  });
  function Latest() {
    const { points } = useProgrammingHistory(query, 10, 20, true);
    return <output>{points?.[0]?.samples?.map((sample) => sample.value).join(',')}</output>;
  }
  render(<Latest />);
  expect(await screen.findByText('Operando')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledWith([binding], { from: 10, to: 20 }, { includeOutside: true });
});
