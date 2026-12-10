import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ProgrammingPanel } from '../ProgrammingModule';
import { buildProgrammingSrcDoc, ProgrammingPreview } from '../ProgrammingPreview';

jest.mock('@grafana/ui', () => ({
  ...jest.requireActual('@grafana/ui'),
  CodeEditor: ({ value, onChange, monacoOptions }: {
    value: string;
    onChange: (value: string) => void;
    monacoOptions: { ariaLabel: string };
  }) => <textarea aria-label={monacoOptions.ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} />,
}));

describe('ProgrammingModule', () => {
  it('exibe os três editores e aplica o HTML ao preview isolado', () => {
    render(<ProgrammingPanel />);

    expect(screen.getByTestId('programming-panel')).toBeInTheDocument();
    const editors = ['programming-css-editor', 'programming-html-editor', 'programming-javascript-editor'];
    expect(screen.getAllByTestId(/^programming-(?:css|html|javascript)-editor$/).map((editor) => editor.dataset.testid)).toEqual(editors);
    const transparent = screen.getByRole('switch', { name: 'Fundo transparente' });
    expect(transparent).not.toBeChecked();
    fireEvent.click(transparent);
    expect(transparent).toBeChecked();

    fireEvent.change(within(screen.getByTestId('programming-html-editor')).getByRole('textbox'), { target: { value: '<strong>Teste</strong>' } });
    fireEvent.click(screen.getByTestId('programming-apply'));

    expect(screen.getByTestId('programming-preview')).toBeInTheDocument();
    expect(screen.getByTitle('Programming preview')).toHaveAttribute('sandbox', 'allow-scripts');
    expect(screen.getByTitle('Programming preview')).toHaveAttribute('srcdoc', expect.stringContaining('<strong>Teste</strong>'));
  });

  it('expõe a ação Novo no cabeçalho do módulo Programming', () => {
    const onNewProgramming = jest.fn();
    render(<ProgrammingPanel variant="editor" onNewProgramming={onNewProgramming} />);

    fireEvent.click(screen.getByTestId('programming-new'));
    expect(onNewProgramming).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['HTML', 'programming-html-editor', '<section>HTML expandido</section>'],
    ['CSS', 'programming-css-editor', 'section { color: green; }'],
    ['JavaScript', 'programming-javascript-editor', 'window.exemplo = 123;'],
  ])('edita %s no modal e só altera a prévia depois de Aplicar', (label, testId, next) => {
    render(<ProgrammingPanel />);
    const preview = screen.getByTitle('Programming preview');
    const originalSource = preview.getAttribute('srcdoc');
    const sidebar = within(screen.getByTestId(testId)).getByRole('textbox') as HTMLTextAreaElement;
    const original = sidebar.value;
    const expand = screen.getByRole('button', { name: `Expandir editor ${label}` });
    const open = () => {
      fireEvent.click(expand);
      return within(screen.getByRole('dialog', { name: `Editor ${label}` }));
    };

    let dialog = open();
    expect(dialog.getByRole('textbox')).toHaveValue(original);
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'descartar' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Cancelar' }));
    expect(sidebar).toHaveValue(original);

    dialog = open();
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'descartar pelo X' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Close dialogue' }));
    expect(sidebar).toHaveValue(original);

    dialog = open();
    fireEvent.change(dialog.getByRole('textbox'), { target: { value: next } });
    fireEvent.click(dialog.getByRole('button', { name: 'Salvar rascunho' }));
    expect(sidebar).toHaveValue(next);
    expect(preview.getAttribute('srcdoc')).toBe(originalSource);
    fireEvent.click(screen.getByTestId('programming-apply'));
    expect(preview).toHaveAttribute('srcdoc', expect.stringContaining(next));
  });

  it('mantém HTML, CSS e JavaScript no documento do iframe sem acesso ao contexto principal', () => {
    const srcDoc = buildProgrammingSrcDoc({
      type: 'programming',
      html: '<div class="box">Motor</div>',
      css: '.box { color: red; }',
      javascript: 'document.body.dataset.ready = "true";',
    });

    expect(srcDoc).toContain('<div class="box">Motor</div>');
    expect(srcDoc).toContain('.box { color: red; }');
    expect(srcDoc).toContain('document.body.dataset.ready');
    expect(srcDoc).not.toContain('allow-same-origin');
  });

  it('fornece ao script somente o valor da PI Point selecionada', () => {
    const srcDoc = buildProgrammingSrcDoc(
      { type: 'programming', html: '<div />', css: '', javascript: 'void window.pimsVision.piPoint.value;' },
      [{ name: 'MOTOR_01', value: 42.5, timestamp: '2026-08-24T12:00:00Z', unit: '°C' }],
    );

    expect(srcDoc).toContain('window.pimsVision = Object.freeze');
    expect(srcDoc).toContain('"name":"MOTOR_01"');
    expect(srcDoc).toContain('"value":42.5');
  });

  it('mantém SIP desativado por padrão e deixa os editores PIMS/HTML disponíveis ao ativá-lo', () => {
    render(<ProgrammingPanel />);
    const sipSwitch = screen.getByRole('switch', { name: 'Usar dados do SIP' });
    expect(sipSwitch).not.toBeChecked();
    expect(screen.queryByTestId('programming-sip-sql-editor')).not.toBeInTheDocument();
    fireEvent.click(sipSwitch);
    expect(screen.getByTestId('programming-sip-sql-editor')).toBeInTheDocument();
    expect(screen.getByTestId('programming-html-editor')).toBeInTheDocument();
    expect(screen.getByTestId('programming-javascript-editor')).toBeInTheDocument();
  });

  it('envia PIMS e SIP juntos sem recriar o iframe quando apenas os dados mudam', () => {
    const document = { type: 'programming' as const, html: '<div />', css: '', javascript: '' };
    const piPoints = [{ name: 'MOTOR_TEMP', value: 72 }];
    const sip = { enabled: true, status: 'success' as const, columns: ['PRODUCAO'], rows: [{ PRODUCAO: 125 }], rowCount: 1, truncated: false };
    const { rerender } = render(<ProgrammingPreview document={document} piPoints={piPoints} sip={sip} />);
    const frame = screen.getByTitle('Programming preview') as HTMLIFrameElement;
    const source = frame.getAttribute('srcdoc');
    const postMessage = jest.spyOn(frame.contentWindow!, 'postMessage');
    const nextSip = { ...sip, rows: [{ PRODUCAO: 130 }], rowCount: 1 };
    rerender(<ProgrammingPreview document={document} piPoints={[{ name: 'MOTOR_TEMP', value: 74 }]} sip={nextSip} />);

    expect(screen.getByTitle('Programming preview')).toBe(frame);
    expect(frame.getAttribute('srcdoc')).toBe(source);
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'PIMS_VISION_UPDATE',
      payload: expect.objectContaining({
        piPointsByName: { MOTOR_TEMP: { name: 'MOTOR_TEMP', value: 74 } },
        sip: expect.objectContaining({ rows: [{ PRODUCAO: 130 }] }),
      }),
    }), '*');
  });

  it('aplica CSP de saída e mantém sandbox sem acesso à origem do Grafana', () => {
    const srcDoc = buildProgrammingSrcDoc({ type: 'programming', html: '', css: '', javascript: '' });
    expect(srcDoc).toContain("connect-src 'none'");
    expect(srcDoc).toContain("navigate-to 'none'");
    expect(srcDoc).not.toContain('allow-same-origin');
  });

  it('envia linhas SIP ao iframe sem incluir SQL, credenciais, cookies ou tokens', () => {
    const srcDoc = buildProgrammingSrcDoc(
      { type: 'programming', html: '', css: '', javascript: '' },
      [],
      { enabled: true, status: 'success', columns: ['PRODUCAO'], rows: [{ PRODUCAO: 125 }], rowCount: 1, truncated: false },
    );
    expect(srcDoc).toContain('"PRODUCAO":125');
    expect(srcDoc).not.toContain('password');
    expect(srcDoc).not.toContain('Authorization');
    expect(srcDoc).not.toContain('cookie');
    expect(srcDoc).not.toContain('__Host-sip-session');
    expect(srcDoc).not.toContain('SELECT PRODUCAO');
  });

  it('mantém o iframe e seu conteúdo ao atualizar os valores PI', () => {
    const document = {
      type: 'programming' as const,
      html: '<div id="output"></div>',
      css: '',
      javascript: 'function atualizar() { htmlNode.getElementById("output").textContent = data.series.length; }',
    };
    const { rerender } = render(<ProgrammingPreview document={document} piPoints={[{ name: 'TAG_A', value: 10 }]} />);
    const frame = screen.getByTitle('Programming preview') as HTMLIFrameElement;
    const source = frame.srcdoc;
    const post = jest.spyOn(frame.contentWindow!, 'postMessage');

    rerender(<ProgrammingPreview document={{ ...document }} piPoints={[{ name: 'TAG_A', value: 20 }]} />);

    expect(screen.getByTitle('Programming preview')).toBe(frame);
    expect(frame.srcdoc).toBe(source);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ piPoint: { name: 'TAG_A', value: 20 } }),
    }), '*');

    rerender(<ProgrammingPreview document={document} />);
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({
      payload: {
        piPoint: null,
        piPoints: [],
        piPointsByName: {},
        sip: { enabled: false, status: 'disabled', columns: [], rows: [], rowCount: 0, truncated: false },
      },
    }), '*');
    expect(frame.srcdoc).toBe(source);
  });

  it('remove a borda externa do elemento transparente sem remover a moldura do preview lateral', () => {
    const document = { type: 'programming' as const, html: '<div />', css: '', javascript: '' };
    const { rerender } = render(<ProgrammingPreview document={document} fill transparentBackground />);
    const preview = screen.getByTestId('programming-preview');

    expect(getComputedStyle(preview).borderWidth).toBe('0px');
    expect(getComputedStyle(preview).borderRadius).toBe('0');

    rerender(<ProgrammingPreview document={document} transparentBackground />);
    expect(getComputedStyle(preview).borderWidth).not.toBe('0px');
  });

  it('fornece todas as tags da consulta por lista e por nome', () => {
    const srcDoc = buildProgrammingSrcDoc(
      { type: 'programming', html: '', css: '', javascript: 'void window.pimsVision.piPoints;' },
      [{ name: 'TAG_A', value: 10 }, { name: 'TAG_B', value: 20 }],
    );

    expect(srcDoc).toContain('"piPointsByName"');
    expect(srcDoc).toContain('"TAG_A"');
    expect(srcDoc).toContain('"TAG_B"');
  });
});
