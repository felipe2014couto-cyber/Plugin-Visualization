import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { createTheme } from '@grafana/data';
import { createDefaultTimeSelection, type DisplayTimeSelection } from '../../../time/timeRange';
import { TimeRangeBar } from '../TimeRangeBar';

jest.mock('@grafana/ui', () => {
  const actual = jest.requireActual('@grafana/ui');
  return {
    ...actual,
    useStyles2: <T,>(getStyles: (theme: unknown) => T) => getStyles(createTheme()),
  };
});

function Harness({ initial, preciseDuration = false }: { initial: DisplayTimeSelection; preciseDuration?: boolean }) {
  const [selection, setSelection] = useState(initial);
  return <TimeRangeBar selection={selection} onChange={setSelection} preciseDuration={preciseDuration} />;
}

describe('TimeRangeBar', () => {
  const now = Date.parse('2026-08-07T12:00:00.000Z');

  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(now));
  afterEach(() => jest.restoreAllMocks());

  it('aplica expressão relativa, navega e retorna para agora', () => {
    render(<Harness initial={createDefaultTimeSelection(now)} />);
    expect(screen.getByTestId('time-range-start')).toHaveValue('*-8h');
    expect(screen.getByTestId('time-range-duration')).toHaveTextContent('8h');

    fireEvent.change(screen.getByTestId('time-range-start'), { target: { value: '*-2h' } });
    fireEvent.click(screen.getByTestId('time-range-apply'));
    expect(screen.getByTestId('time-range-duration')).toHaveTextContent('2h');

    fireEvent.click(screen.getByTestId('time-range-back'));
    expect(screen.getByTestId('time-range-start')).not.toHaveValue('*-2h');
    fireEvent.click(screen.getByTestId('time-range-now'));
    expect(screen.getByTestId('time-range-start')).toHaveValue('*-2h');
    expect(screen.getByTestId('time-range-end')).toHaveValue('*');
  });

  it('indica período inválido sem aplicar', () => {
    render(<Harness initial={createDefaultTimeSelection(now)} />);
    fireEvent.change(screen.getByTestId('time-range-start'), { target: { value: 'inválido' } });
    fireEvent.click(screen.getByTestId('time-range-apply'));
    expect(screen.getByRole('alert')).toHaveTextContent('Período inválido');
    expect(screen.getByTestId('time-range-duration')).toHaveTextContent('8h');
  });

  it('aplica os períodos rápidos e destaca a seleção', () => {
    render(<Harness initial={createDefaultTimeSelection(now)} />);

    expect(screen.queryByTestId('time-range-presets')).toBeNull();
    fireEvent.click(screen.getByTestId('time-range-duration'));
    expect(screen.getByTestId('time-range-duration')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('time-range-preset-8h')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('time-range-preset-1mo'));

    expect(screen.getByTestId('time-range-start')).toHaveValue('*-1mo');
    expect(screen.getByTestId('time-range-end')).toHaveValue('*');
    expect(screen.getByTestId('time-range-duration')).toHaveTextContent('31d');
    expect(screen.queryByTestId('time-range-presets')).toBeNull();
    expect(screen.getByTestId('time-range-duration')).toHaveAttribute('aria-expanded', 'false');
  });

  it('aplica a duração digitada sem mover o fim fixo e navega por essa duração', () => {
    const endExpression = '2026-08-07T12:00:00.000Z';
    const initial = { ...createDefaultTimeSelection(now), endExpression };
    const onChange = jest.fn();
    const { rerender } = render(<TimeRangeBar selection={initial} onChange={onChange} />);

    fireEvent.click(screen.getByTestId('time-range-duration'));
    const input = screen.getByRole('textbox', { name: 'Duração personalizada' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '45 m' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    const next = onChange.mock.calls[0][0];
    expect(next.endExpression).toBe(endExpression);
    expect(next.range).toEqual({ from: now - 45 * 60_000, to: now });
    rerender(<TimeRangeBar selection={next} onChange={onChange} />);
    expect(screen.getByTestId('time-range-duration')).toHaveTextContent('45m');
    fireEvent.click(screen.getByTestId('time-range-back'));
    expect(onChange.mock.calls[1][0].range).toEqual({ from: now - 90 * 60_000, to: now - 45 * 60_000 });
  });

  it('valida a duração e mantém a digitação durante a atualização do período móvel', () => {
    const onChange = jest.fn();
    const { rerender } = render(<TimeRangeBar selection={createDefaultTimeSelection(now)} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('time-range-duration'));
    const input = screen.getByRole('textbox', { name: 'Duração personalizada' });
    fireEvent.change(input, { target: { value: '0m' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '45m' } });
    rerender(<TimeRangeBar selection={createDefaultTimeSelection(now + 5000)} onChange={onChange} />);
    expect(input).toHaveValue('45m');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith({
      startExpression: '*-45m',
      endExpression: '*',
      range: { from: now + 5000 - 45 * 60_000, to: now + 5000 },
    });
  });

  it('exibe duração precisa quando solicitado sem mudar o formato padrão', () => {
    render(<Harness preciseDuration initial={{ startExpression: '2026-08-07 10:00:00', endExpression: '2026-08-07 10:27:38', range: { from: now - (27 * 60 + 38) * 1000, to: now } }} />);
    expect(screen.getByTestId('time-range-duration')).toHaveTextContent('27m38s');
  });
});
