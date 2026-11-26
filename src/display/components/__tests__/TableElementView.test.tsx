import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createTable } from '../../createTable';
import { getTableTrendConsumerId, TableElementView } from '../TableElementView';
import type { PiTrendSeriesResult } from '../../../pi/piDataSource';

const binding = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'TAG_A' };
function pointer(target: Element, type: 'pointerdown' | 'pointermove' | 'pointerup', pointerId: number, clientX: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, { pointerId: { value: pointerId }, clientX: { value: clientX }, clientY: { value: 0 } });
  fireEvent(target, event);
}

describe('TableElementView', () => {
  it('redimensiona duas colunas vizinhas e persiste somente no pointerUp', () => {
    const element = createTable({ id: 'table', item: { binding }, x: 0, y: 0, width: 520 });
    const onTableLayoutChange = jest.fn();
    render(<svg><TableElementView element={element} runtimeStates={new Map()} onTableLayoutChange={onTableLayoutChange} /></svg>);

    const divider = screen.getByTestId('table-resize-table-name');
    pointer(divider, 'pointerdown', 1, 173);
    pointer(divider, 'pointermove', 1, 223);
    expect(onTableLayoutChange).not.toHaveBeenCalled();
    pointer(divider, 'pointerup', 1, 223);

    expect(onTableLayoutChange).toHaveBeenCalled();
    const columns = onTableLayoutChange.mock.calls[0][0];
    const newWidth = onTableLayoutChange.mock.calls[0][1];
    
    // name was ~173.33. Moved +50.
    const name = columns.find((c: { id: string }) => c.id === 'name');
    const value = columns.find((c: { id: string }) => c.id === 'value');
    expect(name.width).toBeCloseTo(223.33, 1);
    expect(value.width).toBeCloseTo(173.33, 1);
    expect(newWidth).toBe(520);
  });

  it('reorganiza as colunas ao arrastar o cabeçalho', () => {
    const element = createTable({ id: 'table', item: { binding }, x: 0, y: 0, width: 520 });
    const onTableLayoutChange = jest.fn();
    render(<svg><TableElementView element={element} runtimeStates={new Map()} onTableLayoutChange={onTableLayoutChange} /></svg>);

    const valueHeader = screen.getByTestId('table-header-table-value');
    pointer(valueHeader, 'pointerdown', 2, 430);
    pointer(valueHeader, 'pointermove', 2, 10);
    pointer(valueHeader, 'pointerup', 2, 10);
    expect(onTableLayoutChange).toHaveBeenCalled();
    expect(onTableLayoutChange.mock.calls[0][0].filter((column: { visible: boolean }) => column.visible).map((column: { id: string }) => column.id)).toEqual(['value', 'name', 'units']);
  });

  it('desenha uma tendência contínua para tag digital com um único estado no intervalo', () => {
    const source = createTable({ id: 'table', item: { binding }, x: 0, y: 0, width: 520 });
    const element = {
      ...source,
      properties: {
        ...source.properties,
        columns: source.properties.columns.map((column) => ({ ...column, visible: column.id === 'name' || column.id === 'trend' })),
      },
    };
    const trendStates = new Map([[getTableTrendConsumerId('table', 0), {
      status: 'success' as const,
      data: { pointName: 'TAG_A', points: [], states: [{ time: 1, value: 'On' }] },
    }]]);
    const { container } = render(<svg><TableElementView element={element} runtimeStates={new Map()} trendStates={trendStates} /></svg>);

    expect(container.querySelector('path[stroke="#6e9fff"]')).not.toBeNull();
    expect(screen.queryByText('—')).not.toBeInTheDocument();
  });

  it('renderiza barra de rolagem horizontal quando o conteúdo excede a viewport', () => {
    const element = createTable({ id: 'table', item: { binding }, x: 0, y: 0, width: 200 });
    // Forçar larguras que excedam 200
    element.properties.columns = element.properties.columns.map(c => ({ ...c, width: 100 }));
    const { container } = render(<svg><TableElementView element={element} runtimeStates={new Map()} /></svg>);
    
    // Deve haver um clip path para o conteúdo com altura reduzida (element.height - SCROLLBAR_HEIGHT)
    const contentClip = container.querySelector('clipPath[id^="table-content-clip-table"] rect');
    expect(contentClip).not.toBeNull();
    expect(Number(contentClip!.getAttribute('height'))).toBe(element.height - 16);
    
    // Deve renderizar a track da scrollbar
    const scrollbarTrack = container.querySelector('rect[fill="rgba(100, 100, 100, 0.2)"]');
    expect(scrollbarTrack).not.toBeNull();
  });

  it('consulta o novo período global no modo histórico e pagina as linhas alinhadas', async () => {
    const element = createTable({ id: 'historical', item: { binding } });
    element.properties.mode = 'historical';
    element.properties.maxRowsPerPage = 1;
    const loadHistorical = jest.fn(async (_bindings, range) => ({
      'ds\u0000pims\u0000TAG_A': { status: 'success' as const, series: { pointName: 'TAG_A', points: [{ time: range.from, value: 12 }, { time: range.to, value: 15 }] } },
    }));
    const { rerender } = render(<svg><TableElementView element={element} runtimeStates={new Map()} timeRange={{ from: 1000, to: 2000 }} loadHistorical={loadHistorical} /></svg>);
    await waitFor(() => expect(screen.getByText('12')).toBeInTheDocument());
    expect(loadHistorical).toHaveBeenCalledWith([binding], { from: 1000, to: 2000 }, { maxDataPoints: 2 });
    fireEvent.click(screen.getByRole('button', { name: 'Próxima página' }));
    expect(await screen.findByText('15')).toBeInTheDocument();
    rerender(<svg><TableElementView element={element} runtimeStates={new Map()} timeRange={{ from: 2000, to: 3000 }} loadHistorical={loadHistorical} /></svg>);
    await waitFor(() => expect(loadHistorical).toHaveBeenLastCalledWith([binding], { from: 2000, to: 3000 }, { maxDataPoints: 2 }));
  });

  it('preserva as linhas anteriores enquanto uma nova janela histórica carrega', async () => {
    const element = createTable({ id: 'historical-retain', item: { binding } });
    element.properties.mode = 'historical';
    let finishRefresh: ((result: Record<string, PiTrendSeriesResult>) => void) | undefined;
    const loadHistorical = jest.fn((_bindings, range) => {
      if (range.to === 2000) {
        return Promise.resolve({
          'ds\u0000pims\u0000TAG_A': { status: 'success' as const, series: { pointName: 'TAG_A', points: [{ time: 1500, value: 42 }] } },
        });
      }
      return new Promise<Record<string, PiTrendSeriesResult>>((resolve) => { finishRefresh = resolve; });
    });
    const { rerender } = render(<svg><TableElementView element={element} runtimeStates={new Map()} timeRange={{ from: 1000, to: 2000 }} loadHistorical={loadHistorical} /></svg>);
    await waitFor(() => expect(screen.getByText('42')).toBeInTheDocument());

    rerender(<svg><TableElementView element={element} runtimeStates={new Map()} timeRange={{ from: 2000, to: 3000 }} loadHistorical={loadHistorical} /></svg>);

    expect(screen.getByText('Carregando histórico…')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    await act(async () => finishRefresh?.({
      'ds\u0000pims\u0000TAG_A': { status: 'success', series: { pointName: 'TAG_A', points: [{ time: 2500, value: 48 }] } },
    }));
    await waitFor(() => expect(screen.getByText('48')).toBeInTheDocument());
  });
});
