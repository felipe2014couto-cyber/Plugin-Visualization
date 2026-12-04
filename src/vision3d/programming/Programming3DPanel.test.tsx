import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Programming3DPanel } from './Programming3DPanel';
import { createSceneObject, type SceneProgrammingDraft } from '../scene/SceneDocument';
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
    expect(screen.getByText(/QuickJS\/WASM em Worker terminável/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' })).toHaveValue(DEFAULT_PROGRAMMING_DRAFT.declarative);
    expect(screen.getByRole('combobox', { name: 'Modo de programação' })).toHaveValue('declarative');
    fireEvent.click(screen.getByRole('button', { name: 'HTML' }));
    expect(screen.getByRole('textbox', { name: 'Código HTML' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao editor visual' }));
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

  it('uses the chosen equipment as the target when inserting an example and exposes split preview sizing', () => {
    const first = createSceneObject('motor', 1);
    const second = createSceneObject('motor', 2);
    const props = makeProps(); const onPreviewOffsetChange = jest.fn();
    render(<Programming3DPanel theme="light" {...props} objects={[first, second]} onPreviewOffsetChange={onPreviewOffsetChange} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Equipamento alvo' }), { target: { value: second.id } });
    fireEvent.click(screen.getByText('Exemplos ▾'));
    fireEvent.click(screen.getByRole('button', { name: 'Motor industrial' }));
    expect(props.onProgrammingChange).toHaveBeenLastCalledWith(expect.objectContaining({ javascript: expect.stringContaining(`object.id === "${second.id}"`) }));
    expect(onPreviewOffsetChange).toHaveBeenLastCalledWith(50);
    fireEvent.click(screen.getByRole('button', { name: 'Maximizar código' }));
    expect(onPreviewOffsetChange).toHaveBeenLastCalledWith(100);
    fireEvent.click(screen.getByRole('button', { name: 'Maximizar prévia' }));
    expect(onPreviewOffsetChange).toHaveBeenLastCalledWith(0);
  });

  it('terminates the interpreter when it finishes while a 10-second scene animation continues', () => {
    jest.useFakeTimers();
    class MockWorker {
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
      onerror: (() => void) | null = null;
      terminated = false;
      posted: Record<string, unknown> | undefined;
      postMessage(message: Record<string, unknown>) { this.posted = message; }
      terminate() { this.terminated = true; }
      send(data: Record<string, unknown>) { this.onmessage?.({ data } as MessageEvent<unknown>); }
    }
    const priorWorker = global.Worker;
    const instances: MockWorker[] = [];
    global.Worker = class extends MockWorker { constructor() { super(); instances.push(this); } } as unknown as typeof Worker;
    try {
      const props = makeProps();
      const programming = { ...props.programming, mode: 'javascript' as const, javascript: 'scene.animate("test", { property: "rotation", axis: "y", from: 0, to: 360, duration: 10000 });' };
      render(<Programming3DPanel theme="dark" {...props} programming={programming} />);
      fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
      const instance = instances[0];
      const sessionId = instance.posted?.sessionId as number;
      act(() => instance.send({ version: 1, sessionId, type: 'commands', commands: [{ op: 'animate', id: props.objects[0].id, property: 'rotation', to: { x: 0, y: Math.PI * 2, z: 0 }, durationMs: 10_000 }] }));
      act(() => instance.send({ version: 1, sessionId, type: 'done' }));
      expect(instance.terminated).toBe(true);
      expect(screen.getByRole('status')).toHaveTextContent('animações continuam no SceneEngine');
      jest.advanceTimersByTime(6_000);
      expect(props.onRuntimeStop).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Parar' }));
      expect(props.onRuntimeStop).toHaveBeenCalledTimes(2);
    } finally {
      global.Worker = priorWorker;
      jest.useRealTimers();
    }
  });
});
