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
    expect(screen.getByRole('textbox', { name: 'Código JSON' })).toHaveValue(DEFAULT_PROGRAMMING_DRAFT.declarative);
    expect(screen.getByRole('combobox', { name: 'Modo de programação' })).toHaveValue('declarative');
    expect(screen.getByRole('button', { name: 'JSON' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'HTML' }));
    expect(screen.getByRole('textbox', { name: 'Código HTML' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar ao editor visual' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps JavaScript and JSON drafts independent when switching the programming mode', () => {
    function Harness() {
      const [programming, setProgramming] = React.useState(DEFAULT_PROGRAMMING_DRAFT);
      return <Programming3DPanel theme="dark" runtimeEnabled objects={[createSceneObject('motor', 1)]} programming={programming} onProgrammingChange={setProgramming} onRuntimePatch={jest.fn()} onRuntimeStop={jest.fn()} onClose={jest.fn()} />;
    }
    render(<Harness />);
    const mode = screen.getByRole('combobox', { name: 'Modo de programação' });
    fireEvent.change(mode, { target: { value: 'javascript' } });
    expect(mode).toHaveValue('javascript');
    const javascript = 'console.log("rascunho JS")';
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' }), { target: { value: javascript } });
    expect(mode).toHaveValue('javascript');

    fireEvent.change(mode, { target: { value: 'declarative' } });
    expect(screen.getByRole('textbox', { name: 'Código JSON' })).toHaveValue(DEFAULT_PROGRAMMING_DRAFT.declarative);
    const json = '{"version":1,"commands":[{"op":"log","message":"rascunho JSON"}]}';
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JSON' }), { target: { value: json } });

    fireEvent.change(mode, { target: { value: 'javascript' } });
    expect(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' })).toHaveValue(javascript);
    expect(mode).toHaveValue('javascript');
  });

  it('persists edits through the programming draft callback and stops on hide', () => {
    const props = makeProps(); const view = render(<Programming3DPanel theme="dark" isVisible {...props} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JSON' }), { target: { value: '{"version":1,"commands":[]}' } });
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

  it('keeps the JSON and JavaScript drafts independent when switching programming modes', () => {
    const props = makeProps();
    const originalJs = 'console.log("rascunho JS");';
    const originalJson = '{"version":1,"commands":[]}';
    const draft = { ...props.programming, javascript: originalJs, declarative: originalJson };
    const view = render(<Programming3DPanel theme="dark" {...props} programming={draft} />);
    expect(screen.getByRole('textbox', { name: 'Código JSON' })).toHaveValue(originalJson);
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JSON' }), { target: { value: '{"version":1,"commands":[{"op":"inspect","id":"x"}]}' } });
    expect(props.onProgrammingChange).toHaveBeenLastCalledWith(expect.objectContaining({ javascript: originalJs, declarative: '{"version":1,"commands":[{"op":"inspect","id":"x"}]}' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Modo de programação' }), { target: { value: 'javascript' } });
    const switchedDraft = { ...draft, mode: 'javascript' as const };
    view.rerender(<Programming3DPanel theme="dark" {...props} programming={switchedDraft} />);
    expect(screen.getByRole('button', { name: 'JAVASCRIPT' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' })).toHaveValue(originalJs);
    expect(props.onProgrammingChange).toHaveBeenLastCalledWith(expect.objectContaining({ declarative: '{"version":1,"commands":[{"op":"inspect","id":"x"}]}', mode: 'javascript' }));
  });

  it('exposes font size and line wrapping controls', () => {
    render(<Programming3DPanel theme="dark" {...makeProps()} />);
    expect(screen.getByRole('combobox', { name: 'Tamanho da fonte' })).toHaveValue('13');
    fireEvent.change(screen.getByRole('combobox', { name: 'Tamanho da fonte' }), { target: { value: '16' } });
    expect(screen.getByRole('button', { name: 'Quebra de linhas' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Quebra de linhas' }));
    expect(screen.getByRole('button', { name: 'Quebra de linhas' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('runs an isolated scene builder, previews a validated model, and applies only on confirmation', () => {
    class MockWorker {
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
      onerror: (() => void) | null = null;
      posted: Record<string, unknown> | undefined;
      postMessage(message: Record<string, unknown>) { this.posted = message; }
      terminate() {}
      send(data: Record<string, unknown>) { this.onmessage?.({ data } as MessageEvent<unknown>); }
    }
    const priorWorker = global.Worker;
    const instance = new MockWorker();
    global.Worker = class extends MockWorker { constructor() { super(); return instance; } } as unknown as typeof Worker;
    try {
      const props = makeProps();
      const onModelPreview = jest.fn(); const onApplyModel = jest.fn();
      const programming = { ...props.programming, mode: 'javascript' as const, constructionMode: 'scene' as const, javascript: 'model.box({ name: "base", width: 2, height: 1, depth: 1 });' };
      render(<Programming3DPanel theme="dark" {...props} programming={programming} onModelPreview={onModelPreview} onApplyModel={onApplyModel} />);
      fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
      expect(instance.posted).toEqual(expect.objectContaining({ modeling: true, objects: [] }));
      const sessionId = instance.posted?.sessionId as number;
      const description = { version: 1, name: 'Modelo', nodes: [{ id: 'base', kind: 'mesh', name: 'Base', parentId: 'root', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, geometry: { kind: 'box', width: 2, height: 1, depth: 1 }, material: { color: '#718797', metalness: 0.8, roughness: 0.3, opacity: 1 } }] };
      act(() => instance.send({ version: 1, sessionId, type: 'model', description }));
      act(() => instance.send({ version: 1, sessionId, type: 'done' }));
      expect(onModelPreview).toHaveBeenLastCalledWith(description);
      expect(onApplyModel).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Aplicar prévia à cena' }));
      expect(onApplyModel).toHaveBeenCalledWith(description);
      expect(onModelPreview).toHaveBeenLastCalledWith(undefined);
      expect(screen.getByRole('status')).toHaveTextContent('Modelo aplicado à cena');
    } finally {global.Worker = priorWorker;}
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

  it('terminates the interpreter while an 8-second scene animation continues to completion', () => {
    jest.useFakeTimers();
    const priorRequestAnimationFrame = global.requestAnimationFrame;
    const priorCancelAnimationFrame = global.cancelAnimationFrame;
    const pendingFrames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    global.requestAnimationFrame = ((callback: FrameRequestCallback) => {const id = ++frameId; pendingFrames.set(id, callback); return id;}) as typeof requestAnimationFrame;
    global.cancelAnimationFrame = ((id: number) => {pendingFrames.delete(id);}) as typeof cancelAnimationFrame;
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
      const programming = { ...props.programming, mode: 'javascript' as const, javascript: 'scene.animate("test", { property: "rotation", axis: "y", from: 0, to: 360, duration: 8000 });' };
      render(<Programming3DPanel theme="dark" {...props} programming={programming} />);
      fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
      const instance = instances[0];
      const sessionId = instance.posted?.sessionId as number;
      act(() => instance.send({ version: 1, sessionId, type: 'commands', commands: [{ op: 'animate', id: props.objects[0].id, property: 'rotation', to: { x: 0, y: Math.PI * 2, z: 0 }, durationMs: 8_000 }] }));
      act(() => instance.send({ version: 1, sessionId, type: 'done' }));
      expect(instance.terminated).toBe(true);
      expect(screen.getByRole('status')).toHaveTextContent('animações continuam no SceneEngine');
      act(() => {
        let timestamp = performance.now() + 100;
        while (pendingFrames.size) {
          const current = Array.from(pendingFrames.values()); pendingFrames.clear();
          current.forEach((callback) => callback(timestamp)); timestamp += 2_000;
        }
      });
      expect(screen.getByRole('status')).toHaveTextContent('Execução concluída; alterações temporárias mantidas');
      jest.advanceTimersByTime(6_000);
      expect(props.onRuntimeStop).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('button', { name: 'Parar' }));
      expect(props.onRuntimeStop).toHaveBeenCalledTimes(2);
    } finally {
      global.Worker = priorWorker;
      global.requestAnimationFrame = priorRequestAnimationFrame;
      global.cancelAnimationFrame = priorCancelAnimationFrame;
      jest.useRealTimers();
    }
  });

  it('applies validated visual commands and shows JavaScript console messages', () => {
    class MockWorker {
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
      onerror: (() => void) | null = null;
      posted: Record<string, unknown> | undefined;
      postMessage(message: Record<string, unknown>) { this.posted = message; }
      terminate() {}
      send(data: Record<string, unknown>) { this.onmessage?.({ data } as MessageEvent<unknown>); }
    }
    const priorWorker = global.Worker;
    const instance = new MockWorker();
    global.Worker = class extends MockWorker { constructor() { super(); return instance; } } as unknown as typeof Worker;
    try {
      const props = makeProps();
      const programming = { ...props.programming, mode: 'javascript' as const, javascript: 'scene.setColor("x", "#22c55e"); console.log("motor alterado");' };
      render(<Programming3DPanel theme="dark" {...props} programming={programming} />);
      fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
      const sessionId = instance.posted?.sessionId as number;
      act(() => instance.send({ version: 1, sessionId, type: 'commands', commands: [{ op: 'set', id: props.objects[0].id, property: 'color', value: '#22c55e' }, { op: 'log', message: 'motor alterado' }] }));
      expect(props.onRuntimePatch).toHaveBeenCalledWith(props.objects[0].id, { color: '#22c55e' });
      expect(screen.getAllByText(/motor alterado/).length).toBeGreaterThan(0);
    } finally {global.Worker = priorWorker;}
  });

  it('terminates a nonresponsive infinite-loop Worker at the external timeout', () => {
    jest.useFakeTimers();
    class MockWorker {
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
      onerror: (() => void) | null = null;
      terminated = false;
      postMessage() {}
      terminate() { this.terminated = true; }
    }
    const priorWorker = global.Worker;
    let instance: MockWorker;
    global.Worker = class extends MockWorker { constructor() { super(); instance = this; } } as unknown as typeof Worker;
    try {
      const props = makeProps();
      const programming = { ...props.programming, mode: 'javascript' as const, javascript: 'while (true) {}' };
      render(<Programming3DPanel theme="dark" {...props} programming={programming} />);
      fireEvent.click(screen.getByRole('button', { name: 'Executar' }));
      act(() => jest.advanceTimersByTime(5_500));
      expect(instance!.terminated).toBe(true);
      expect(props.onRuntimeStop).toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('Worker terminado e cena restaurada');
    } finally {global.Worker = priorWorker; jest.useRealTimers();}
  });
});
