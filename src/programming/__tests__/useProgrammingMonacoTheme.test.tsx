import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useProgrammingMonacoTheme } from '../useProgrammingMonacoTheme';

const editor = {} as Parameters<ReturnType<typeof useProgrammingMonacoTheme>>[0];
const setTheme = jest.fn();
const defineTheme = jest.fn();
const monaco = { editor: { setTheme, defineTheme } } as unknown as Parameters<ReturnType<typeof useProgrammingMonacoTheme>>[1];

function Probe({ theme }: { theme: 'dark' | 'light' }) {
  const onEditorDidMount = useProgrammingMonacoTheme(theme);
  return <button type="button" onClick={() => onEditorDidMount(editor, monaco)}>Mount editor</button>;
}

describe('useProgrammingMonacoTheme', () => {
  beforeEach(() => {setTheme.mockClear(); defineTheme.mockClear();});

  it('aplica o tema do PIMS Vision ao montar e alterna sem desmontar o editor', () => {
    const { rerender } = render(<Probe theme="dark" />);
    fireEvent.click(screen.getByRole('button', { name: 'Mount editor' }));
    expect(setTheme).toHaveBeenLastCalledWith('grafana-dark');
    expect(defineTheme).toHaveBeenLastCalledWith('grafana-dark', expect.objectContaining({ base: 'vs-dark', colors: expect.objectContaining({ 'editor.background': '#111b24', 'editor.foreground': '#e8f1f7' }) }));

    rerender(<Probe theme="light" />);
    expect(setTheme).toHaveBeenLastCalledWith('grafana-light');
    expect(defineTheme).toHaveBeenLastCalledWith('grafana-light', expect.objectContaining({ base: 'vs', colors: expect.objectContaining({ 'editor.background': '#ffffff', 'editor.foreground': '#1b2b35' }) }));
  });
});
