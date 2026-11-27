import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useProgrammingMonacoTheme } from '../useProgrammingMonacoTheme';

const editor = {} as Parameters<ReturnType<typeof useProgrammingMonacoTheme>>[0];
const setTheme = jest.fn();
const monaco = { editor: { setTheme } } as unknown as Parameters<ReturnType<typeof useProgrammingMonacoTheme>>[1];

function Probe({ theme }: { theme: 'dark' | 'light' }) {
  const onEditorDidMount = useProgrammingMonacoTheme(theme);
  return <button type="button" onClick={() => onEditorDidMount(editor, monaco)}>Mount editor</button>;
}

describe('useProgrammingMonacoTheme', () => {
  beforeEach(() => setTheme.mockClear());

  it('aplica o tema do PIMS Vision ao montar e alterna sem desmontar o editor', () => {
    const { rerender } = render(<Probe theme="dark" />);
    fireEvent.click(screen.getByRole('button', { name: 'Mount editor' }));
    expect(setTheme).toHaveBeenLastCalledWith('grafana-dark');

    rerender(<Probe theme="light" />);
    expect(setTheme).toHaveBeenLastCalledWith('grafana-light');
  });
});
