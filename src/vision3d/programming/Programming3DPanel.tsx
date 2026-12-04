import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CodeEditor, type CodeEditorMonacoOptions } from '@grafana/ui';
import { useProgrammingMonacoTheme } from '../../programming/useProgrammingMonacoTheme';
import type { SceneObjectDocument, SceneProgrammingDraft, Vector3Value } from '../scene/SceneDocument';
import { interpolateVector, parseProgrammingRuntime, patchForSet, PROGRAMMING_LIMITS, type RuntimeCommand, type RuntimePatch } from './ProgrammingRuntime';
import { PROGRAMMING_LIMITS as WORKER_LIMITS, PROGRAMMING_PROTOCOL_VERSION, type ProgrammingWorkerResponse } from './ProgrammingWorkerProtocol';

type CodeTab = 'html' | 'css' | 'javascript';
const LIMITS = { html: 64_000, css: 64_000, javascript: PROGRAMMING_LIMITS.sourceChars };
const options: CodeEditorMonacoOptions = { folding: true, lineNumbersMinChars: 3, scrollBeyondLastLine: false, fontFamily: 'Consolas, Monaco, monospace', fontSize: 13, formatOnPaste: true, formatOnType: true };
type EditorMount = NonNullable<React.ComponentProps<typeof CodeEditor>['onEditorDidMount']>;
const buttonStyle = (theme: 'dark' | 'light', active = false): React.CSSProperties => ({ padding: '6px 10px', border: `1px solid ${theme === 'dark' ? '#496170' : '#9aabb4'}`, borderRadius: 4, color: theme === 'dark' ? '#e8f1f7' : '#1b2b35', background: active ? (theme === 'dark' ? '#315a73' : '#dcebf2') : (theme === 'dark' ? '#182630' : '#f6f8f9'), cursor: 'pointer' });
interface Log { at: string; level: string; message: string; }
interface Props {
  theme: 'dark' | 'light'; isVisible?: boolean; runtimeEnabled: boolean; objects: readonly SceneObjectDocument[];
  programming: SceneProgrammingDraft; onProgrammingChange: (draft: SceneProgrammingDraft) => void;
  onRuntimePatch: (id: string, patch: RuntimePatch) => void; onRuntimeStop: () => void; onClose: () => void;
}
const JS_EXAMPLES: Record<'motor' | 'tank' | 'rollers' | 'infinite', string> = {
  motor: 'const motor = scene.getObjects().find((object) => object.type === "motor");\nif (motor) {\n  scene.setColor(motor.id, "#22c55e");\n  scene.animate(motor.id, { property: "rotation", axis: "y", from: 0, to: 360, duration: 2500 });\n  console.log(`Motor demonstrativo: ${motor.name}`);\n}',
  tank: 'const tank = scene.getObjects().find((object) => object.type.includes("Tank"));\nconst simulatedLevel = 65;\nif (tank && simulatedLevel > 50) {\n  scene.setColor(tank.id, "#38bdf8");\n  scene.setOpacity(tank.id, 0.85);\n} else if (tank) {\n  scene.setColor(tank.id, "#f59e0b");\n}\nconsole.log(`Nível fictício: ${simulatedLevel}%`);',
  rollers: 'const rollers = scene.getObjects().filter((object) => object.type === "roller").slice(0, 3);\nfor (let index = 0; index < rollers.length; index += 1) {\n  scene.animate(rollers[index].id, { property: "rotation", axis: "x", from: 0, to: 360, duration: 3000 + index * 200 });\n}\nconsole.log(`${rollers.length} rolos demonstrativos`);',
  infinite: 'while (true) {}',
};
function safeResponse(value: unknown): value is ProgrammingWorkerResponse {
  if (!value || typeof value !== 'object') {return false;}
  const item = value as Record<string, unknown>;
  if (item.version !== PROGRAMMING_PROTOCOL_VERSION || !Number.isSafeInteger(item.sessionId) || typeof item.type !== 'string') {return false;}
  if (item.type === 'log') {return ['log', 'warn', 'error'].includes(String(item.level)) && typeof item.message === 'string' && item.message.length <= WORKER_LIMITS.logChars;}
  if (item.type === 'error') {return typeof item.message === 'string' && item.message.length <= 512;}
  if (item.type === 'commands') {return Array.isArray(item.commands) && item.commands.length <= WORKER_LIMITS.commands;}
  return item.type === 'done' || item.type === 'validated';
}

export function Programming3DPanel({ theme, isVisible = true, runtimeEnabled, objects, programming, onProgrammingChange, onRuntimePatch, onRuntimeStop, onClose }: Props) {
  const [tab, setTab] = useState<CodeTab>('javascript');
  const [status, setStatus] = useState('Rascunho inerte. JavaScript controlado executa somente em Simulação.');
  const [logs, setLogs] = useState<Log[]>([]);
  const [targetId, setTargetId] = useState(objects.find((object) => object.type === 'motor')?.id ?? objects[0]?.id ?? '');
  const frames = useRef<Set<number>>(new Set());
  const worker = useRef<Worker>();
  const watchdog = useRef<number>();
  const session = useRef(0);
  const completionProvider = useRef<{ dispose: () => void }>();
  const running = useRef(false);
  const monacoTheme = useProgrammingMonacoTheme(theme);
  const currentLimit = LIMITS[tab];
  const contents: Record<CodeTab, string> = { html: programming.html, css: programming.css, javascript: programming.mode === 'javascript' ? programming.javascript : programming.declarative };
  const isWithinLimit = Object.entries(contents).every(([key, value]) => value.length <= LIMITS[key as CodeTab]);
  const update = (key: CodeTab, value: string) => onProgrammingChange({ ...programming, ...(key === 'javascript' ? (programming.mode === 'javascript' ? { javascript: value } : { declarative: value }) : { [key]: value }) });
  const addLog = (level: string, message: string) => setLogs((current) => [...current, { at: new Date().toLocaleTimeString(), level, message: message.slice(0, 240) }].slice(-PROGRAMMING_LIMITS.logs));

  const onEditorMount: EditorMount = useCallback((editor, monaco) => {
    monacoTheme(editor, monaco);
    completionProvider.current?.dispose();
    const language = programming.mode === 'javascript' ? 'javascript' : programming.mode === 'declarative' ? 'json' : 'javascript';
    completionProvider.current = monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: ['.', '"', ':'],
      provideCompletionItems: (model, position) => {
        if (model !== editor.getModel()) {return { suggestions: [] };}
        const snippets = programming.mode === 'javascript' ? [
          ['scene.getObjects()', 'scene.getObjects()'], ['scene.getObject(id)', 'scene.getObject("${1:object-id}")'],
          ['scene.setColor(id, color)', 'scene.setColor(${1:object.id}, "#22c55e")'], ['scene.animate(id, options)', 'scene.animate(${1:object.id}, { property: "rotation", axis: "y", from: 0, to: 360, duration: 2000 })'], ['console.log()', 'console.log(${1:"mensagem"})'],
        ] : [['inspect', '{ "op": "inspect", "id": "${1:object-id}" }'], ['set cor', '{ "op": "set", "id": "${1:object-id}", "property": "color", "value": "#22c55e" }'], ['animação', '{ "op": "animate", "id": "${1:object-id}", "property": "rotation", "to": { "x": 0, "y": 6.28, "z": 0 }, "durationMs": 2500 }']];
        const word = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: position.column };
        return { suggestions: snippets.map(([label, insertText]) => ({ label, kind: monaco.languages.CompletionItemKind.Snippet, insertText, insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, range })) };
      },
    });
  }, [monacoTheme, programming.mode]);

  const stop = useCallback((message = 'Execução parada; alterações temporárias removidas.') => {
    running.current = false;
    if (watchdog.current) {window.clearTimeout(watchdog.current); watchdog.current = undefined;}
    worker.current?.terminate(); worker.current = undefined;
    frames.current.forEach((frame) => cancelAnimationFrame(frame)); frames.current.clear();
    onRuntimeStop(); setStatus(message);
  }, [onRuntimeStop]);
  useEffect(() => {
    if (!isVisible || !runtimeEnabled) {stop();}
    return () => { stop(); completionProvider.current?.dispose(); };
  }, [isVisible, runtimeEnabled, stop]);
  useEffect(() => () => completionProvider.current?.dispose(), []);

  const executeCommands = (commands: RuntimeCommand[]) => {
    const scheduleFrame = (callback: FrameRequestCallback) => {
      let frame = 0; frame = requestAnimationFrame((now) => { frames.current.delete(frame); callback(now); }); frames.current.add(frame);
    };
    const nextLogs: string[] = [];
    const runtimeValues = new Map<string, Partial<Record<'position' | 'rotation' | 'scale', Vector3Value>>>();
    const animations = commands.filter((command): command is Extract<RuntimeCommand, { op: 'animate' }> => command.op === 'animate').length;
    let pendingAnimations = animations;
    commands.forEach((command) => {
      if (!running.current) {return;}
      if (command.op === 'log') {nextLogs.push(command.message); return;}
      if (command.op === 'inspect') {const object = objects.find((item) => item.id === command.id); if (object) {nextLogs.push(JSON.stringify({ id: object.id, type: object.type, name: object.name, position: object.position, rotation: object.rotation, scale: object.scale, color: object.color, visible: object.visible }));} return;}
      if (command.op === 'set') {if (command.property === 'position' || command.property === 'rotation' || command.property === 'scale') {const values = runtimeValues.get(command.id) ?? {}; values[command.property] = command.value; runtimeValues.set(command.id, values);} onRuntimePatch(command.id, patchForSet(command)); return;}
      const object = objects.find((item) => item.id === command.id); if (!object) {return;}
      const current = runtimeValues.get(command.id)?.[command.property] ?? object[command.property]; const start = performance.now();
      const tick = (now: number) => {if (!running.current) {return;} const progress = Math.min(1, (now - start) / command.durationMs); const value = interpolateVector(current, command.to, progress); const values = runtimeValues.get(command.id) ?? {}; values[command.property] = value; runtimeValues.set(command.id, values); onRuntimePatch(command.id, { [command.property]: value }); if (progress < 1) {scheduleFrame(tick);} else {pendingAnimations -= 1; if (pendingAnimations === 0) {running.current = false; setStatus('Execução concluída; alterações temporárias mantidas até Parar.');}}}; scheduleFrame(tick);
    });
    if (nextLogs.length) {nextLogs.slice(-WORKER_LIMITS.logs).forEach((message) => addLog('log', message));}
    if (!animations) {running.current = false; setStatus(`Execução concluída · ${commands.length} comandos temporários.`);}
  };

  const validate = () => {
    if (!isWithinLimit) {setStatus(`O conteúdo excede o limite de ${currentLimit} caracteres.`); return;}
    if (programming.mode === 'declarative') {try {parseProgrammingRuntime(programming.declarative, objects); setStatus('JSON declarativo válido; comandos e limites aprovados.');} catch (error) {setStatus(error instanceof Error ? error.message : 'Documento inválido.');} return;}
    const active = worker.current; active?.terminate();
    const instance = new Worker(new URL('./ProgrammingWorker.ts', import.meta.url), { type: 'module' }); worker.current = instance;
    const id = ++session.current; setStatus('Validando sintaxe JavaScript…'); watchdog.current = window.setTimeout(() => stop('Tempo máximo ao validar excedido; Worker encerrado.'), 5_500);
    instance.onmessage = (event: MessageEvent<unknown>) => {if (!safeResponse(event.data) || event.data.sessionId !== id) {return;} if (event.data.type === 'validated') {stop('Sintaxe JavaScript válida. A validação não executa o código.');} else if (event.data.type === 'error') {stop(`Erro de sintaxe: ${event.data.message}`);}};
    instance.onerror = () => stop('Falha no Worker de validação; encerrado.');
    instance.postMessage({ version: PROGRAMMING_PROTOCOL_VERSION, type: 'validate', sessionId: id, source: programming.javascript });
  };

  const run = () => {
    stop('Preparando execução isolada…');
    if (!isVisible || !runtimeEnabled) {setStatus('Execução permitida somente no modo Simulação e com este módulo visível.'); return;}
    if (!isWithinLimit) {setStatus(`Conteúdo acima do limite de ${currentLimit} caracteres.`); return;}
    if (programming.mode === 'declarative') {
      let commands: RuntimeCommand[]; try {commands = parseProgrammingRuntime(programming.declarative, objects);} catch (error) {setStatus(error instanceof Error ? error.message : 'Documento inválido.'); return;}
      if (!commands.length) {setStatus('Programa válido, sem comandos para executar.'); return;} running.current = true; executeCommands(commands); return;
    }
    const id = ++session.current; const instance = new Worker(new URL('./ProgrammingWorker.ts', import.meta.url), { type: 'module' }); worker.current = instance; running.current = true;
    setStatus('JavaScript controlado em execução no interpretador QuickJS isolado…');
    watchdog.current = window.setTimeout(() => stop('Tempo máximo de 5,5 s excedido; Worker terminado e cena restaurada.'), 5_500);
    instance.onmessage = (event: MessageEvent<unknown>) => {
      if (!safeResponse(event.data) || event.data.sessionId !== id) {return;}
      const response = event.data;
      if (response.type === 'log') {addLog(response.level, response.message); return;}
      if (response.type === 'error') {stop(`Execução cancelada: ${response.message}`); addLog('error', response.message); return;}
      if (response.type === 'commands') {
        try {const checked = parseProgrammingRuntime(JSON.stringify({ version: 1, commands: response.commands }), objects); executeCommands(checked);}
        catch (error) {stop(error instanceof Error ? error.message : 'Comandos rejeitados pelo validador.');}
        return;
      }
      if (response.type === 'done') {if (!frames.current.size) {running.current = false; if (watchdog.current) {window.clearTimeout(watchdog.current); watchdog.current = undefined;} instance.terminate(); if (worker.current === instance) {worker.current = undefined;} setStatus('Execução JavaScript concluída; overrides temporários mantidos até Parar.');}}
    };
    instance.onerror = () => {stop('Falha no Worker; execução encerrada e cena restaurada.');};
    instance.postMessage({ version: PROGRAMMING_PROTOCOL_VERSION, type: 'start', sessionId: id, source: programming.javascript, objects: objects.map(({ id: objectId, name, type, position, rotation, scale, color, visible }) => ({ id: objectId, name, type, position, rotation, scale, color, visible })) });
  };

  const format = () => {
    if (programming.mode === 'declarative') {try {onProgrammingChange({ ...programming, declarative: JSON.stringify(JSON.parse(programming.declarative), null, 2) }); setStatus('JSON declarativo formatado.');} catch {setStatus('Não foi possível formatar: JSON inválido.');} return;}
    setStatus('Use o formatador integrado do Monaco; o formatador JSON não modifica JavaScript.');
  };
  const loadExample = (example: 'motor' | 'tank' | 'rollers' | 'infinite') => {
    if (example !== 'infinite' && !objects.length) {setStatus('Adicione equipamentos à cena antes de carregar exemplos.'); return;}
    setTargetId(objects.find((item) => (example === 'motor' ? item.type === 'motor' : example === 'tank' ? item.type.includes('Tank') : item.type === 'roller'))?.id ?? objects[0]?.id ?? '');
    onProgrammingChange({ ...programming, mode: 'javascript', javascript: JS_EXAMPLES[example] }); setTab('javascript');
    setStatus(example === 'infinite' ? 'Exemplo de segurança carregado. Executar demonstra o limite externo; Parar encerra o Worker.' : `Exemplo ${example} carregado como rascunho inerte; revise e pressione Executar.`);
  };

  return <section aria-label="Programação 3D" data-testid="programming-3d-panel" style={{ position: 'absolute', inset: 8, zIndex: 8, display: isVisible ? 'flex' : 'none', flexDirection: 'column', minHeight: 0, padding: 12, color: theme === 'dark' ? '#e8f1f7' : '#1b2b35', background: theme === 'dark' ? '#111b24' : '#fff', border: '1px solid #607989', borderRadius: 6, boxShadow: '0 8px 32px #0008' }}>
    <header style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><strong style={{ marginRight: 'auto' }}>Programação 3D</strong><button type="button" style={buttonStyle(theme)} onClick={run} disabled={!isVisible || !runtimeEnabled}>Executar</button><button type="button" style={buttonStyle(theme)} onClick={() => stop()}>Parar</button><button type="button" style={buttonStyle(theme)} onClick={run} disabled={!isVisible || !runtimeEnabled}>Reiniciar</button><button type="button" style={buttonStyle(theme)} onClick={validate}>Validar</button><button type="button" style={buttonStyle(theme)} onClick={format}>Formatar</button><button type="button" style={buttonStyle(theme)} onClick={() => setLogs([])}>Limpar console</button><button type="button" style={buttonStyle(theme)} onClick={() => loadExample('motor')}>Exemplo motor</button><button type="button" style={buttonStyle(theme)} onClick={() => loadExample('tank')}>Exemplo tanque</button><button type="button" style={buttonStyle(theme)} onClick={() => loadExample('rollers')}>Exemplo rolos</button><button type="button" style={buttonStyle(theme)} onClick={() => loadExample('infinite')}>Loop infinito</button><button type="button" style={buttonStyle(theme)} onClick={onClose} aria-label="Fechar programação 3D">Fechar</button></header>
    <p role="status" style={{ margin: '8px 0', fontSize: 12 }}>{status}</p>
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 8 }}>Modo de código<select aria-label="Modo de programação" value={programming.mode} onChange={(event) => {stop(); onProgrammingChange({ ...programming, mode: event.currentTarget.value as SceneProgrammingDraft['mode'] });}} style={{ ...buttonStyle(theme), minWidth: 180 }}><option value="javascript">JavaScript controlado</option><option value="declarative">JSON declarativo</option></select><span>API v{programming.apiVersion} · Simulação</span></label>
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, marginBottom: 8 }}>Alvo de exemplo<select aria-label="Equipamento alvo" value={targetId} onChange={(event) => setTargetId(event.currentTarget.value)} style={{ ...buttonStyle(theme), minWidth: 180 }}>{objects.map((object) => <option key={object.id} value={object.id}>{object.name} · {object.id}</option>)}</select></label>
    <nav aria-label="Linguagens" style={{ display: 'flex', gap: 6, marginBottom: 8 }}>{(['html', 'css', 'javascript'] as CodeTab[]).map((name) => <button key={name} type="button" style={buttonStyle(theme, tab === name)} aria-pressed={tab === name} onClick={() => setTab(name)}>{name.toUpperCase()}</button>)}<small style={{ alignSelf: 'center', marginLeft: 'auto' }}>{contents[tab].length}/{LIMITS[tab]} caracteres</small></nav>
    <div style={{ flex: 1, minHeight: 180, border: '1px solid #607989' }} data-testid="programming-3d-editor"><CodeEditor language={tab === 'javascript' ? (programming.mode === 'javascript' ? 'javascript' : 'json') : tab} value={contents[tab]} height="100%" showLineNumbers onChange={(value) => update(tab, value ?? '')} onEditorDidMount={onEditorMount} monacoOptions={{ ...options, ariaLabel: `Código ${tab.toUpperCase()}` }} /></div>
    <small style={{ marginTop: 4 }}>JavaScript roda em QuickJS/WASM num Web Worker terminável, sem DOM, Grafana, rede ou PI. Só a API versionada da cena é exposta. HTML/CSS são rascunhos inertes nesta fase. O JSON declarativo continua disponível.</small>
    <section aria-label="Console" style={{ minHeight: 48, maxHeight: 90, overflow: 'auto', marginTop: 8, padding: 8, background: theme === 'dark' ? '#0b1218' : '#f2f5f7', fontFamily: 'monospace', fontSize: 12 }}><strong>Console</strong>{logs.length ? logs.map((log, index) => <div key={`${index}-${log.at}-${log.message}`}><time>{log.at}</time> [{log.level}] {log.message}</div>) : <div>{isWithinLimit ? 'Sem mensagens.' : 'Há conteúdo acima do limite permitido.'}</div>}</section>
  </section>;
}
