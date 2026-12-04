import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CodeEditor, type CodeEditorMonacoOptions } from '@grafana/ui';
import { useProgrammingMonacoTheme } from '../../programming/useProgrammingMonacoTheme';
import type { SceneObjectDocument, Vector3Value } from '../scene/SceneDocument';
import { interpolateVector, parseProgrammingRuntime, patchForSet, PROGRAMMING_LIMITS, type RuntimeCommand, type RuntimePatch } from './ProgrammingRuntime';

type CodeTab = 'html' | 'css' | 'javascript';
type Draft = Record<CodeTab, string>;

const LIMITS = { html: 64_000, css: 64_000, javascript: PROGRAMMING_LIMITS.sourceChars };
const starter: Draft = {
  html: '<section class="card">\n  <strong>Componente 3D</strong>\n  <span>Rascunho local</span>\n</section>',
  css: '.card {\n  display: grid;\n  gap: 8px;\n  padding: 16px;\n  color: #e8f1f7;\n  background: #1c2b36;\n  border-radius: 8px;\n}',
  javascript: '{\n  "version": 1,\n  "commands": []\n}',
};
const options: CodeEditorMonacoOptions = {
  folding: true,
  lineNumbersMinChars: 3,
  scrollBeyondLastLine: false,
  fontFamily: 'Consolas, Monaco, monospace',
  fontSize: 13,
  formatOnPaste: true,
  formatOnType: true,
};
type EditorMount = NonNullable<React.ComponentProps<typeof CodeEditor>['onEditorDidMount']>;
const buttonStyle = (theme: 'dark' | 'light', active = false): React.CSSProperties => ({
  padding: '6px 10px',
  border: `1px solid ${theme === 'dark' ? '#496170' : '#9aabb4'}`,
  borderRadius: 4,
  color: theme === 'dark' ? '#e8f1f7' : '#1b2b35',
  background: active ? (theme === 'dark' ? '#315a73' : '#dcebf2') : (theme === 'dark' ? '#182630' : '#f6f8f9'),
  cursor: 'pointer',
});

interface Props {
  theme: 'dark' | 'light';
  isVisible?: boolean;
  runtimeEnabled: boolean;
  objects: readonly SceneObjectDocument[];
  onRuntimePatch: (id: string, patch: RuntimePatch) => void;
  onRuntimeStop: () => void;
  onClose: () => void;
}

export function Programming3DPanel({ theme, isVisible = true, runtimeEnabled, objects, onRuntimePatch, onRuntimeStop, onClose }: Props) {
  const [draft, setDraft] = useState<Draft>(starter);
  const [tab, setTab] = useState<CodeTab>('javascript');
  const [status, setStatus] = useState('Runtime declarativo em Simulação. JavaScript arbitrário não é executado.');
  const [logs, setLogs] = useState<string[]>([]);
  const [targetId, setTargetId] = useState(objects.find((object) => object.type === 'motor')?.id ?? objects[0]?.id ?? '');
  const frames = useRef<Set<number>>(new Set());
  const completionProvider = useRef<{ dispose: () => void }>();
  const running = useRef(false);
  const monacoTheme = useProgrammingMonacoTheme(theme);
  const onEditorMount: EditorMount = useCallback((editor, monaco) => {
    monacoTheme(editor, monaco);
    completionProvider.current?.dispose();
    completionProvider.current = monaco.languages.registerCompletionItemProvider('json', {
      triggerCharacters: ['"', ':'],
      provideCompletionItems: (model) => {
        if (model !== editor.getModel()) {return { suggestions: [] };}
        const snippets = [
          ['inspect', '{ "op": "inspect", "id": "${1:object-id}" }'],
          ['set cor', '{ "op": "set", "id": "${1:object-id}", "property": "color", "value": "#22c55e" }'],
          ['set posição', '{ "op": "set", "id": "${1:object-id}", "property": "position", "value": { "x": 0, "y": 0, "z": 0 } }'],
          ['set rotação', '{ "op": "set", "id": "${1:object-id}", "property": "rotation", "value": { "x": 0, "y": 0, "z": 0 } }'],
          ['animação', '{ "op": "animate", "id": "${1:object-id}", "property": "rotation", "to": { "x": 0, "y": 6.28, "z": 0 }, "durationMs": 2500 }'],
          ['mensagem de log', '{ "op": "log", "message": "${1:demonstração}" }'],
        ];
        return { suggestions: snippets.map(([label, insertText]) => ({
          label,
          kind: monaco.languages.CompletionItemKind.Snippet,
          insertText,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          range: model.getFullModelRange(),
        })) };
      },
    });
  }, [monacoTheme]);
  const currentLimit = LIMITS[tab];
  const isWithinLimit = useMemo(() => Object.entries(draft).every(([key, value]) => value.length <= LIMITS[key as CodeTab]), [draft]);

  const update = (value: string) => setDraft((current) => ({ ...current, [tab]: value }));
  const stop = () => {
    running.current = false;
    frames.current.forEach((frame) => cancelAnimationFrame(frame));
    frames.current.clear();
    onRuntimeStop();
    setStatus('Execução parada; alterações temporárias removidas.');
  };
  useEffect(() => {
    if (!isVisible || !runtimeEnabled) {stop();}
    const scheduledFrames = frames.current;
    return () => {
      running.current = false;
      scheduledFrames.forEach((frame) => cancelAnimationFrame(frame));
      scheduledFrames.clear();
      onRuntimeStop();
    };
  // stop callback is stable in the parent; visibility controls executor lifetime.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVisible, runtimeEnabled]);
  useEffect(() => () => completionProvider.current?.dispose(), []);

  const validate = () => {
    const oversized = (Object.keys(LIMITS) as CodeTab[]).find((key) => draft[key].length > LIMITS[key]);
    if (oversized) {setStatus(`O conteúdo ${oversized.toUpperCase()} excede ${LIMITS[oversized]} caracteres.`); return;}
    try {
      parseProgrammingRuntime(draft.javascript, objects);
      setStatus('Formato, comandos e limites válidos.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Documento inválido.');
    }
  };

  const run = () => {
    stop();
    if (!runtimeEnabled) {setStatus('A execução temporária está disponível somente em Simulação fictícia.'); return;}
    let commands: RuntimeCommand[];
    try { commands = parseProgrammingRuntime(draft.javascript, objects); }
    catch (error) {setStatus(error instanceof Error ? error.message : 'Documento inválido.'); return;}
    if (!commands.length) {setStatus('Programa válido, sem comandos para executar.'); return;}
    running.current = true;
    const scheduleFrame = (callback: FrameRequestCallback) => {
      let frame = 0;
      frame = requestAnimationFrame((now) => {
        frames.current.delete(frame);
        callback(now);
      });
      frames.current.add(frame);
    };
    const nextLogs: string[] = [];
    const runtimeValues = new Map<string, Partial<Record<'position' | 'rotation' | 'scale', Vector3Value>>>();
    const animations = commands.filter((command): command is Extract<RuntimeCommand, { op: 'animate' }> => command.op === 'animate').length;
    let pendingAnimations = animations;
    commands.forEach((command) => {
      if (!running.current) {return;}
      if (command.op === 'log') {nextLogs.push(command.message); return;}
      if (command.op === 'inspect') {
        const object = objects.find((item) => item.id === command.id);
        if (object) {nextLogs.push(JSON.stringify({ id: object.id, type: object.type, name: object.name, position: object.position, rotation: object.rotation, scale: object.scale, color: object.color, visible: object.visible }));}
        return;
      }
      if (command.op === 'set') {
        if (command.property === 'position' || command.property === 'rotation' || command.property === 'scale') {
          const values = runtimeValues.get(command.id) ?? {};
          values[command.property] = command.value;
          runtimeValues.set(command.id, values);
        }
        onRuntimePatch(command.id, patchForSet(command)); return;
      }
      const object = objects.find((item) => item.id === command.id);
      if (!object) {return;}
      const current = runtimeValues.get(command.id)?.[command.property] ?? object[command.property];
      const start = performance.now();
      const tick = (now: number) => {
        if (!running.current) {return;}
        const progress = Math.min(1, (now - start) / command.durationMs);
        const value = interpolateVector(current, command.to, progress);
        const values = runtimeValues.get(command.id) ?? {};
        values[command.property] = value;
        runtimeValues.set(command.id, values);
        onRuntimePatch(command.id, { [command.property]: value });
        if (progress < 1) {scheduleFrame(tick);}
        else {
          pendingAnimations -= 1;
          if (pendingAnimations === 0 && running.current) {setStatus('Animação declarativa concluída; alterações temporárias mantidas até Parar.');}
        }
      };
      scheduleFrame(tick);
    });
    setLogs(nextLogs.slice(-PROGRAMMING_LIMITS.logs));
    setStatus(animations ? `Runtime declarativo em execução · ${commands.length} comandos limitados.` : `Runtime declarativo concluído · ${commands.length} comandos temporários.`);
  };

  const format = () => {
    if (tab !== 'javascript') {setStatus('Formatação automática disponível para a DSL JSON na aba JavaScript.'); return;}
    try {
      const parsed: unknown = JSON.parse(draft.javascript);
      setDraft((current) => ({ ...current, javascript: JSON.stringify(parsed, null, 2) }));
      setStatus('DSL JSON formatada.');
    } catch {
      setStatus('Não foi possível formatar: JSON inválido.');
    }
  };

  const loadExample = (example: 'motor' | 'tank' | 'rollers') => {
    const expectedTypes = example === 'motor' ? ['motor'] : example === 'tank' ? ['verticalTank', 'horizontalTank', 'rectangularReservoir'] : ['roller'];
    const object = objects.find((item) => item.id === targetId && expectedTypes.includes(item.type))
      ?? objects.find((item) => expectedTypes.includes(item.type));
    if (!object) {setStatus(`Adicione um equipamento compatível (${example}) à cena antes de carregar esse exemplo.`); return;}
    setTargetId(object.id);
    const commands: RuntimeCommand[] = example === 'motor'
      ? [{ op: 'set', id: object.id, property: 'color', value: '#22c55e' }, { op: 'set', id: object.id, property: 'name', value: `${object.name} · demonstração` }, { op: 'log', message: 'Motor em demonstração fictícia.' }]
      : example === 'tank'
        ? [{ op: 'set', id: object.id, property: 'color', value: '#38bdf8' }, { op: 'set', id: object.id, property: 'name', value: `${object.name} · nível simulado 65%` }, { op: 'log', message: 'Nível demonstrativo: 65% (dado fictício).' }]
        : [{ op: 'animate', id: object.id, property: 'rotation', to: { x: object.rotation.x, y: object.rotation.y + Math.PI * 2, z: object.rotation.z }, durationMs: 2500 }, { op: 'log', message: 'Animação declarativa finita de demonstração.' }];
    setDraft((current) => ({ ...current, javascript: JSON.stringify({ version: 1, commands }, null, 2) }));
    setTab('javascript');
    setStatus(`Exemplo ${example} carregado; revise e pressione Executar.`);
  };

  return <section aria-label="Programação 3D" data-testid="programming-3d-panel" style={{ position: 'absolute', inset: 8, zIndex: 8, display: isVisible ? 'flex' : 'none', flexDirection: 'column', minHeight: 0, padding: 12, color: theme === 'dark' ? '#e8f1f7' : '#1b2b35', background: theme === 'dark' ? '#111b24' : '#fff', border: '1px solid #607989', borderRadius: 6, boxShadow: '0 8px 32px #0008' }}>
    <header style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <strong style={{ marginRight: 'auto' }}>Programação 3D</strong>
      <button type="button" style={buttonStyle(theme)} onClick={run} disabled={!isVisible || !runtimeEnabled}>Executar DSL</button>
      <button type="button" style={buttonStyle(theme)} onClick={stop}>Parar</button>
      <button type="button" style={buttonStyle(theme)} onClick={run} disabled={!isVisible || !runtimeEnabled}>Reiniciar</button>
      <button type="button" style={buttonStyle(theme)} onClick={validate}>Validar</button>
      <button type="button" style={buttonStyle(theme)} onClick={format}>Formatar JSON</button>
      <button type="button" style={buttonStyle(theme)} onClick={() => setLogs([])}>Limpar console</button>
      <button type="button" style={buttonStyle(theme)} onClick={() => loadExample('motor')}>Exemplo motor</button>
      <button type="button" style={buttonStyle(theme)} onClick={() => loadExample('tank')}>Exemplo tanque</button>
      <button type="button" style={buttonStyle(theme)} onClick={() => loadExample('rollers')}>Exemplo rolos</button>
      <button type="button" style={buttonStyle(theme)} onClick={onClose} aria-label="Fechar programação 3D">Fechar</button>
    </header>
    <p role="status" style={{ margin: '8px 0', fontSize: 12 }}>{status}</p>
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 8 }}>Alvo dos exemplos<select aria-label="Equipamento alvo" value={targetId} onChange={(event) => setTargetId(event.currentTarget.value)} style={{ ...buttonStyle(theme), minWidth: 180 }}>{objects.map((object) => <option key={object.id} value={object.id}>{object.name} · {object.id}</option>)}</select></label>
    <nav aria-label="Linguagens" style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
      {(['html', 'css', 'javascript'] as CodeTab[]).map((name) => <button key={name} type="button" style={buttonStyle(theme, tab === name)} aria-pressed={tab === name} onClick={() => setTab(name)}>{name.toUpperCase()}</button>)}
      <small style={{ alignSelf: 'center', marginLeft: 'auto' }}>{draft[tab].length}/{currentLimit} caracteres</small>
    </nav>
    <div style={{ flex: 1, minHeight: 180, border: '1px solid #607989' }} data-testid="programming-3d-editor">
      <CodeEditor language={tab === 'javascript' ? 'json' : tab} value={draft[tab]} height="100%" showLineNumbers onChange={(value) => update(value ?? '')} onEditorDidMount={onEditorMount} monacoOptions={{ ...options, ariaLabel: `Código ${tab.toUpperCase()}` }} />
    </div>
    <small style={{ marginTop: 4 }}>HTML e CSS ficam como rascunho nesta fase. JavaScript aceita só DSL JSON versionada; JavaScript arbitrário, PI, rede e DOM não são executados. Monaco oferece busca (Ctrl+F) e diagnóstico JSON.</small>
    <section aria-label="Console" style={{ minHeight: 48, maxHeight: 90, overflow: 'auto', marginTop: 8, padding: 8, background: theme === 'dark' ? '#0b1218' : '#f2f5f7', fontFamily: 'monospace', fontSize: 12 }}>
      <strong>Console</strong>{logs.length ? logs.map((log, index) => <div key={`${index}-${log}`}>{log}</div>) : <div>{isWithinLimit ? 'Sem mensagens.' : 'Há conteúdo acima do limite permitido.'}</div>}
    </section>
  </section>;
}
