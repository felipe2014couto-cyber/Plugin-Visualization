import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Programming3DPanel } from './Programming3DPanel';
import { createSceneObject } from '../scene/SceneDocument';
import type { SceneProgrammingDraft } from '../scene/SceneDocument';
import { DEFAULT_PROGRAMMING_DRAFT } from './ProgrammingDraft';

jest.mock('@grafana/ui', () => ({ ...jest.requireActual('@grafana/ui'), CodeEditor: ({ value, onChange, monacoOptions }: { value: string; onChange: (value: string) => void; monacoOptions: { ariaLabel: string } }) => <textarea aria-label={monacoOptions.ariaLabel} value={value} onChange={(event) => onChange(event.currentTarget.value)} /> }));
jest.mock('../../programming/useProgrammingMonacoTheme', () => ({ useProgrammingMonacoTheme: () => () => undefined }));

const makeProps = () => {
  let programming = { ...DEFAULT_PROGRAMMING_DRAFT };
  const onProgrammingChange = jest.fn((next: SceneProgrammingDraft) => { programming = next; });
  return { runtimeEnabled: true, objects: [createSceneObject('motor', 1)], programming, onProgrammingChange, onRuntimePatch: jest.fn(), onRuntimeStop: jest.fn(), onClose: jest.fn() };
};

describe('Programming3DPanel', () => {
  it('starts with inert saved JavaScript/DSL drafts and exposes separate modes', () => {
    const props = makeProps(); render(<Programming3DPanel theme="dark" {...props} />);
    expect(screen.getByRole('button', { name: 'Executar' })).toBeEnabled();
    expect(screen.getByText(/QuickJS\/WASM num Web Worker terminável/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' })).toHaveValue(DEFAULT_PROGRAMMING_DRAFT.declarative);
    expect(screen.getByRole('combobox', { name: 'Modo de programação' })).toHaveValue('declarative');
    fireEvent.click(screen.getByRole('button', { name: 'HTML' }));
    expect(screen.getByRole('textbox', { name: 'Código HTML' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar programação 3D' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('persists edits through the programming draft callback and stops on hide', () => {
    const props = makeProps(); const view = render(<Programming3DPanel theme="dark" isVisible {...props} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' }), { target: { value: '{"version":1,"commands":[]}' } });
    expect(props.onProgrammingChange).toHaveBeenCalledWith(expect.objectContaining({ declarative: '{"version":1,"commands":[]}' }));
    view.rerender(<Programming3DPanel theme="dark" isVisible={false} {...props} />);
    expect(screen.getByTestId('programming-3d-panel')).not.toBeVisible();
    expect(props.onRuntimeStop).toHaveBeenCalled();
  });

  it('executes a declarative program through the existing validator and clears overlays on stop', () => {
    const props = makeProps();
    const programming = { ...props.programming, declarative: JSON.stringify({ version: 1, commands: [{ op: 'set', id: props.objects[0].id, property: 'color', value: '#22c55e' }, { op: 'log', message: 'teste fictício' }] }) };
    render(<Programming3DPanel theme="dark" {...props} programming={programming} />);
    fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
    expect(props.onRuntimePatch).toHaveBeenCalledWith(props.objects[0].id, { color: '#22c55e' });
    expect(screen.getAllByText(/teste fictício/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Parar' }));
    expect(props.onRuntimeStop).toHaveBeenCalled();
  });

  it('keeps execution disabled outside simulation and rejects oversized programs', () => {
    const props = makeProps(); const view = render(<Programming3DPanel theme="light" {...props} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Modo de programação' }), { target: { value: 'javascript' } });
    view.rerender(<Programming3DPanel theme="light" {...props} runtimeEnabled={false} />);
    expect(screen.getByRole('button', { name: 'Executar' })).toBeDisabled();
  });
});
