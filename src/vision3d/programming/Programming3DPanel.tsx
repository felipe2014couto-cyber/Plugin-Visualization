import React, { useMemo, useState } from 'react';
import { CodeEditor, type CodeEditorMonacoOptions } from '@grafana/ui';
import { useProgrammingMonacoTheme } from '../../programming/useProgrammingMonacoTheme';

type CodeTab = 'html' | 'css' | 'javascript';
type Draft = Record<CodeTab, string>;

const LIMITS = { html: 64_000, css: 64_000, javascript: 64_000 };
const starter: Draft = {
  html: '<section class="card">\n  <strong>Componente 3D</strong>\n  <span>Rascunho local</span>\n</section>',
  css: '.card {\n  display: grid;\n  gap: 8px;\n  padding: 16px;\n  color: #e8f1f7;\n  background: #1c2b36;\n  border-radius: 8px;\n}',
  javascript: '// A execução de código está desativada até a validação do sandbox no Chromium.\n// Nesta fase, use o editor visual para alterar a cena.',
};
const options: CodeEditorMonacoOptions = {
  folding: true,
  lineNumbersMinChars: 3,
  scrollBeyondLastLine: false,
  fontFamily: 'Consolas, Monaco, monospace',
  fontSize: 13,
};
const buttonStyle = (theme: 'dark' | 'light', active = false): React.CSSProperties => ({
  padding: '6px 10px',
  border: `1px solid ${theme === 'dark' ? '#496170' : '#9aabb4'}`,
  borderRadius: 4,
  color: theme === 'dark' ? '#e8f1f7' : '#1b2b35',
  background: active ? (theme === 'dark' ? '#315a73' : '#dcebf2') : (theme === 'dark' ? '#182630' : '#f6f8f9'),
  cursor: 'pointer',
});

export function Programming3DPanel({ theme, isVisible = true, onClose }: { theme: 'dark' | 'light'; isVisible?: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState<Draft>(starter);
  const [tab, setTab] = useState<CodeTab>('javascript');
  const [status, setStatus] = useState('Execução bloqueada: sandbox ainda sem homologação Chromium.');
  const monacoTheme = useProgrammingMonacoTheme(theme);
  const currentLimit = LIMITS[tab];
  const isWithinLimit = useMemo(() => Object.entries(draft).every(([key, value]) => value.length <= LIMITS[key as CodeTab]), [draft]);

  const update = (value: string) => setDraft((current) => ({ ...current, [tab]: value }));
  const validate = () => {
    const oversized = (Object.keys(LIMITS) as CodeTab[]).find((key) => draft[key].length > LIMITS[key]);
    setStatus(oversized ? `O conteúdo ${oversized.toUpperCase()} excede ${LIMITS[oversized]} caracteres.` : 'Limites de tamanho válidos. A análise de sintaxe e a execução dependem do sandbox homologado.');
  };

  return <section aria-label="Programação 3D" data-testid="programming-3d-panel" style={{ position: 'absolute', inset: 8, zIndex: 8, display: isVisible ? 'flex' : 'none', flexDirection: 'column', minHeight: 0, padding: 12, color: theme === 'dark' ? '#e8f1f7' : '#1b2b35', background: theme === 'dark' ? '#111b24' : '#fff', border: '1px solid #607989', borderRadius: 6, boxShadow: '0 8px 32px #0008' }}>
    <header style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <strong style={{ marginRight: 'auto' }}>Programação 3D</strong>
      <button type="button" style={{ ...buttonStyle(theme), opacity: 0.55 }} disabled title="Execução arbitrária desativada até validar o isolamento no Chromium">Executar</button>
      <button type="button" style={{ ...buttonStyle(theme), opacity: 0.55 }} disabled title="Não há execução ativa">Parar</button>
      <button type="button" style={buttonStyle(theme)} onClick={validate}>Validar limites</button>
      <button type="button" style={buttonStyle(theme)} onClick={() => { setDraft(starter); setStatus('Exemplo inicial restaurado.'); }}>Restaurar exemplo</button>
      <button type="button" style={buttonStyle(theme)} onClick={onClose} aria-label="Fechar programação 3D">Fechar</button>
    </header>
    <p role="status" style={{ margin: '8px 0', fontSize: 12 }}>{status}</p>
    <nav aria-label="Linguagens" style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
      {(['html', 'css', 'javascript'] as CodeTab[]).map((name) => <button key={name} type="button" style={buttonStyle(theme, tab === name)} aria-pressed={tab === name} onClick={() => setTab(name)}>{name.toUpperCase()}</button>)}
      <small style={{ alignSelf: 'center', marginLeft: 'auto' }}>{draft[tab].length}/{currentLimit} caracteres</small>
    </nav>
    <div style={{ flex: 1, minHeight: 180, border: '1px solid #607989' }} data-testid="programming-3d-editor">
      <CodeEditor language={tab === 'javascript' ? 'javascript' : tab} value={draft[tab]} height="100%" showLineNumbers onChange={(value) => update(value ?? '')} onEditorDidMount={monacoTheme} monacoOptions={{ ...options, ariaLabel: `Código ${tab.toUpperCase()}` }} />
    </div>
    <section aria-label="Console" style={{ minHeight: 48, maxHeight: 90, overflow: 'auto', marginTop: 8, padding: 8, background: theme === 'dark' ? '#0b1218' : '#f2f5f7', fontFamily: 'monospace', fontSize: 12 }}>
      <strong>Console</strong><div>{isWithinLimit ? 'Pronto para validação estática de limites.' : 'Há conteúdo acima do limite permitido.'}</div>
    </section>
  </section>;
}
