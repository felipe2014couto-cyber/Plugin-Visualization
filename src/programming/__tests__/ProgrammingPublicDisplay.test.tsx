import React from 'react';
import { render, screen } from '@testing-library/react';
import { createProgramming } from '../../display/createProgramming';
import { ProgrammingDisplayElementView } from '../ProgrammingDisplayElementView';
import { useProgrammingHistory } from '../useProgrammingHistory';

jest.mock('../useProgrammingHistory', () => ({
  useProgrammingHistory: jest.fn(() => ({ points: [{ name: 'PRIVATE', value: 999 }], status: undefined })),
}));

jest.mock('../ProgrammingPreview', () => ({
  ProgrammingPreview: ({ piPoints }: { piPoints?: Array<{ name: string; value: unknown }> }) => (
    <pre data-testid="public-programming-points">{JSON.stringify(piPoints)}</pre>
  ),
}));

describe('Programming em dashboards públicos', () => {
  beforeEach(() => jest.clearAllMocks());

  it('usa somente os pontos entregues pelas consultas do dashboard público e não consulta PI diretamente', () => {
    const element = createProgramming({
      html: '<span></span>', css: '', javascript: '',
      query: [{ name: 'LFS_DC1_ST_200', binding: { dataSourceUid: 'grafana', serverPath: 'public', pointName: 'PI1' } }],
    });
    const publicPoints = [{ name: 'LFS_DC1_ST_200', value: 12.5, samples: [{ timestamp: 10, value: 12.5 }] }];

    render(<svg><ProgrammingDisplayElementView
      element={element}
      runtimeStates={new Map()}
      editable={false}
      range={{ from: 0, to: 20 }}
      publicPoints={publicPoints}
    /></svg>);

    expect(useProgrammingHistory).toHaveBeenCalledWith([], 0, 20, true, undefined);
    expect(screen.getByTestId('public-programming-points')).toHaveTextContent('12.5');
    expect(screen.getByTestId('public-programming-points')).not.toHaveTextContent('999');
  });
});
