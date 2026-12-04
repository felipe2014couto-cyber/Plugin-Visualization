import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Programming3DPanel } from './Programming3DPanel';
import { createSceneObject } from '../scene/SceneDocument';

jest.mock('@grafana/ui', () => ({
  ...jest.requireActual('@grafana/ui'),
  CodeEditor: ({ value, onChange, monacoOptions }: { value: string; onChange: (value: string) => void; monacoOptions: { ariaLabel: string } }) => <textarea aria-label={monacoOptions.ariaLabel} value={value} onChange={(event) => onChange(event.currentTarget.value)} />,
}));

const makeProps = () => ({ runtimeEnabled: true, objects: [createSceneObject('motor', 1)], onRuntimePatch: jest.fn(), onRuntimeStop: jest.fn(), onClose: jest.fn() });

describe('Programming3DPanel', () => {
  it('expõe as linguagens, mas declara que só a DSL é executada', () => {
    const props = makeProps();
    render(<Programming3DPanel theme="dark" {...props} />);
    expect(screen.getByRole('button', { name: 'Executar DSL' })).toBeEnabled();
    expect(screen.getByText(/JavaScript arbitrário, PI, rede e DOM não são executados/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'HTML' }));
    expect(screen.getByRole('textbox', { name: 'Código HTML' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar programação 3D' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('preserva o rascunho e encerra runtime quando o painel fica oculto', () => {
    const props = makeProps();
    const view = render(<Programming3DPanel theme="dark" isVisible {...props} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' }), { target: { value: 'rascunho preservado' } });
    view.rerender(<Programming3DPanel theme="dark" isVisible={false} {...props} />);
    expect(screen.getByTestId('programming-3d-panel')).not.toBeVisible();
    expect(props.onRuntimeStop).toHaveBeenCalled();
    view.rerender(<Programming3DPanel theme="dark" isVisible {...props} />);
    expect(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' })).toHaveValue('rascunho preservado');
  });

  it('aplica exemplo por comandos validados e remove o overlay ao parar', () => {
    const props = makeProps();
    render(<Programming3DPanel theme="dark" {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Exemplo motor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Executar DSL' }));
    expect(props.onRuntimePatch).toHaveBeenCalledWith(props.objects[0].id, { color: '#22c55e' });
    expect(props.onRuntimePatch).toHaveBeenCalledWith(props.objects[0].id, { name: `${props.objects[0].name} · demonstração` });
    expect(screen.getByText('Motor em demonstração fictícia.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Parar' }));
    expect(props.onRuntimeStop).toHaveBeenCalled();
  });

  it('rejeita código acima do limite e não executa', () => {
    const props = makeProps();
    render(<Programming3DPanel theme="light" {...props} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' }), { target: { value: 'x'.repeat(32_001) } });
    fireEvent.click(screen.getByRole('button', { name: 'Executar DSL' }));
    expect(screen.getByRole('status')).toHaveTextContent('excede 32000 caracteres');
    expect(props.onRuntimePatch).not.toHaveBeenCalled();
  });

  it('mantém runtime desativado em Online/Histórico e para ao trocar o modo', () => {
    const props = makeProps();
    const view = render(<Programming3DPanel theme="dark" {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Exemplo motor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Executar DSL' }));
    expect(props.onRuntimePatch).toHaveBeenCalled();
    view.rerender(<Programming3DPanel theme="dark" {...props} runtimeEnabled={false} />);
    expect(props.onRuntimeStop).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Executar DSL' })).toBeDisabled();
  });
});
