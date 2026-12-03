import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Programming3DPanel } from './Programming3DPanel';

jest.mock('@grafana/ui', () => ({
  ...jest.requireActual('@grafana/ui'),
  CodeEditor: ({ value, onChange, monacoOptions }: { value: string; onChange: (value: string) => void; monacoOptions: { ariaLabel: string } }) => <textarea aria-label={monacoOptions.ariaLabel} value={value} onChange={(event) => onChange(event.currentTarget.value)} />,
}));

describe('Programming3DPanel', () => {
  it('oferece as linguagens e mantém execução arbitrária bloqueada', () => {
    const close = jest.fn();
    render(<Programming3DPanel theme="dark" onClose={close} />);
    expect(screen.getByRole('button', { name: 'Executar' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Parar' })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'HTML' }));
    expect(screen.getByRole('textbox', { name: 'Código HTML' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar programação 3D' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('avisa quando a aba ultrapassa o limite de tamanho sem executar o conteúdo', () => {
    render(<Programming3DPanel theme="light" onClose={() => undefined} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Código JAVASCRIPT' }), { target: { value: 'x'.repeat(64_001) } });
    expect(screen.getByText('Há conteúdo acima do limite permitido.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Validar limites' }));
    expect(screen.getByRole('status')).toHaveTextContent('JAVASCRIPT excede 64000 caracteres');
  });
});
