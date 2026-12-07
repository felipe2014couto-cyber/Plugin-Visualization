import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CodeEditor } from '@grafana/ui';
import { useProgrammingMonacoTheme } from '../../programming/useProgrammingMonacoTheme';
import type { SceneObjectDocument, SceneProgrammingDraft, Vector3Value } from '../scene/SceneDocument';
import { interpolateVector, parseProgrammingRuntime, patchForSet, PROGRAMMING_LIMITS, type RuntimeCommand, type RuntimePatch } from './ProgrammingRuntime';
import { PROGRAMMING_LIMITS as WORKER_LIMITS, PROGRAMMING_PROTOCOL_VERSION, type ProgrammingWorkerResponse } from './ProgrammingWorkerProtocol';
import { parseCustomModel, type CustomModelDescription } from './CustomModel';
import { CUSTOM_MODEL_EXAMPLES, type CustomModelExampleId } from './CustomModelExamples';

type CodeTab = 'html' | 'css' | 'javascript' | 'json';
const LIMITS: Record<CodeTab, number> = { html: 64_000, css: 64_000, javascript: PROGRAMMING_LIMITS.sourceChars, json: PROGRAMMING_LIMITS.sourceChars };
type EditorMount = NonNullable<React.ComponentProps<typeof CodeEditor>['onEditorDidMount']>;
const buttonStyle = (theme: 'dark' | 'light', active = false): React.CSSProperties => ({ padding: '6px 10px', border: `1px solid ${theme === 'dark' ? '#496170' : '#9aabb4'}`, borderRadius: 4, color: theme === 'dark' ? '#e8f1f7' : '#1b2b35', background: active ? (theme === 'dark' ? '#315a73' : '#dcebf2') : (theme === 'dark' ? '#182630' : '#f6f8f9'), cursor: 'pointer' });
interface Log { at: string; level: string; message: string; }
interface Props {
  theme: 'dark' | 'light'; isVisible?: boolean; runtimeEnabled: boolean; objects: readonly SceneObjectDocument[];
  programming: SceneProgrammingDraft; onProgrammingChange: (draft: SceneProgrammingDraft) => void;
  onRuntimePatch: (id: string, patch: RuntimePatch) => void; onRuntimeStop: () => void; onClose: () => void;
  onModelPreview?: (description?: CustomModelDescription) => void;
  onApplyModel?: (description: CustomModelDescription) => void;
  onPreviewOffsetChange?: (percent: number) => void;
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
  if (item.type === 'model') {return !!item.description && typeof item.description === 'object';}
  return item.type === 'done' || item.type === 'validated';
}

export function Programming3DPanel({ theme, isVisible = true, runtimeEnabled, objects, programming, onProgrammingChange, onRuntimePatch, onRuntimeStop, onClose, onModelPreview, onApplyModel, onPreviewOffsetChange }: Props) {
  const [tab, setTab] = useState<CodeTab>(programming.mode === 'declarative' ? 'json' : 'javascript');
  const [status, setStatus] = useState('Rascunho inerte. JavaScript controlado executa somente em Simulação.');
  const [logs, setLogs] = useState<Log[]>([]);
  const [modelPreview, setModelPreview] = useState<CustomModelDescription>();
  const [targetId, setTargetId] = useState(objects.find((object) => object.type === 'motor')?.id ?? objects[0]?.id ?? '');
  const [split, setSplit] = useState(50);
  const [consoleHeight, setConsoleHeight] = useState(110);
  const [consoleCollapsed, setConsoleCollapsed] = useState(false);
  const [layoutMode, setLayoutMode] = useState<'split' | 'code' | 'preview'>('split');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fontSize, setFontSize] = useState(13);
  const [wrapLines, setWrapLines] = useState(true);
  const editorHost = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Parameters<EditorMount>[0]>();
  const [editorHeight, setEditorHeight] = useState(400);
  const frames = useRef<Set<number>>(new Set());
  const worker = useRef<Worker>();
  const watchdog = useRef<number>();
  const session = useRef(0);
  const completionProvider = useRef<{ dispose: () => void }>();
  const running = useRef(false);
  const monacoTheme = useProgrammingMonacoTheme(theme);
  const programmingRef = useRef(programming);
  programmingRef.current = programming;
  const writeProgramming = useCallback((next: SceneProgrammingDraft) => {
    programmingRef.current = next;
    onProgrammingChange(next);
  }, [onProgrammingChange]);
  const currentLimit = LIMITS[tab];
  const contents: Record<CodeTab, string> = { html: programming.html, css: programming.css, javascript: programming.javascript, json: programming.declarative };
  const isWithinLimit = Object.entries(contents).every(([key, value]) => value.length <= LIMITS[key as CodeTab]);
  const update = (key: CodeTab, value: string) => writeProgramming({ ...programmingRef.current, ...(key === 'json' ? { declarative: value } : { [key]: value }) });
  const addLog = (level: string, message: string) => setLogs((current) => [...current, { at: new Date().toLocaleTimeString(), level, message: message.slice(0, 240) }].slice(-PROGRAMMING_LIMITS.logs));

  useEffect(() => {
    setTab(programming.mode === 'declarative' ? 'json' : 'javascript');
  }, [programming.mode]);

  const onEditorMount: EditorMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoTheme(editor, monaco);
    completionProvider.current?.dispose();
    const language = tab === 'json' ? 'json' : tab === 'html' ? 'html' : tab === 'css' ? 'css' : 'javascript';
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
  }, [monacoTheme, programming.mode, tab]);

  useEffect(() => {
    editorRef.current?.updateOptions({ fontSize, wordWrap: wrapLines ? 'on' : 'off' });
  }, [fontSize, wrapLines]);

  useEffect(() => {
    onPreviewOffsetChange?.(!isVisible ? 0 : layoutMode === 'code' ? 100 : layoutMode === 'preview' ? 0 : split);
  }, [isVisible, layoutMode, split, onPreviewOffsetChange]);
  useEffect(() => {
    const host = editorHost.current;
    if (!host || !isVisible) {return;}
    const layout = () => {
      const height = Math.max(180, Math.floor(host.clientHeight));
      setEditorHeight(height);
      window.requestAnimationFrame(() => editorRef.current?.layout());
    };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(layout);
    observer?.observe(host);
    layout();
    return () => observer?.disconnect();
  }, [isVisible, layoutMode, consoleCollapsed, consoleHeight, split, tab]);

  const stop = useCallback((message = 'Execução parada; alterações temporárias removidas.') => {
    running.current = false;
    session.current += 1;
    if (watchdog.current) {window.clearTimeout(watchdog.current); watchdog.current = undefined;}
    worker.current?.terminate(); worker.current = undefined;
    frames.current.forEach((frame) => cancelAnimationFrame(frame)); frames.current.clear();
    onRuntimeStop(); onModelPreview?.(undefined); setModelPreview(undefined); setStatus(message);
  }, [onRuntimeStop, onModelPreview]);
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
    stop('Validando conteúdo…');
    if (!isWithinLimit) {setStatus(`O conteúdo excede o limite de ${currentLimit} caracteres.`); return;}
    if (programming.mode === 'declarative') {try {parseProgrammingRuntime(programming.declarative, objects); setStatus('JSON declarativo válido; comandos e limites aprovados.');} catch (error) {setStatus(error instanceof Error ? error.message : 'Documento inválido.');} return;}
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
    const modeling = (programming.constructionMode ?? 'existing') === 'scene';
    if (modeling && programming.mode !== 'javascript') {setStatus('Construir cena usa JavaScript controlado, validado e isolado no QuickJS.'); return;}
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
      if (response.type === 'model') {
        try {
          const description = parseCustomModel(response.description);
          setModelPreview(description); onModelPreview?.(description);
          setStatus(`Prévia transacional pronta: ${description.nodes.length} nós. Revise antes de aplicar à cena.`);
        } catch (error) {stop(error instanceof Error ? error.message : 'O modelo foi rejeitado pelo validador.');}
        return;
      }
      if (response.type === 'error') {stop(`Execução cancelada: ${response.message}`); addLog('error', response.message); return;}
      if (response.type === 'commands') {
        try {const checked = parseProgrammingRuntime(JSON.stringify({ version: 1, commands: response.commands }), objects); executeCommands(checked);}
        catch (error) {stop(error instanceof Error ? error.message : 'Comandos rejeitados pelo validador.');}
        return;
      }
      if (response.type === 'done') {
        if (watchdog.current) {window.clearTimeout(watchdog.current); watchdog.current = undefined;}
        instance.terminate();
        if (worker.current === instance) {worker.current = undefined;}
        if (!frames.current.size) {running.current = false; if (!modeling) {setStatus('Execução JavaScript concluída; overrides temporários mantidos até Parar.');}}
        else {setStatus('Interpretador encerrado; animações continuam no SceneEngine (limite 10 s).');}
      }
    };
    instance.onerror = () => {stop('Falha no Worker; execução encerrada e cena restaurada.');};
    instance.postMessage({ version: PROGRAMMING_PROTOCOL_VERSION, type: 'start', sessionId: id, source: programming.javascript, modeling, objects: modeling ? [] : objects.map(({ id: objectId, name, type, position, rotation, scale, color, visible }) => ({ id: objectId, name, type, position, rotation, scale, color, visible })) });
  };

  const format = () => {
    if (programming.mode === 'declarative') {try {writeProgramming({ ...programmingRef.current, declarative: JSON.stringify(JSON.parse(programming.declarative), null, 2) }); setStatus('JSON declarativo formatado.');} catch {setStatus('Não foi possível formatar: JSON inválido.');} return;}
    const action = editorRef.current?.getAction('editor.action.formatDocument');
    if (action) {void action.run().then(() => setStatus('Código formatado pelo Monaco.')).catch(() => setStatus('O Monaco não disponibilizou um formatador para este conteúdo.'));}
    else {setStatus('O Monaco não disponibilizou um formatador para este conteúdo.');}
  };
  const loadExample = (example: 'motor' | 'tank' | 'rollers' | 'infinite' | CustomModelExampleId) => {
    if (example in CUSTOM_MODEL_EXAMPLES) {
      stop();
      writeProgramming({ ...programmingRef.current, mode: 'javascript', constructionMode: 'scene', javascript: CUSTOM_MODEL_EXAMPLES[example as CustomModelExampleId] });
      setTab('javascript'); setStatus(`Exemplo ${example} carregado como rascunho inerte; execute para pré-visualizar.`); return;
    }
    if (example !== 'infinite' && !objects.length) {setStatus('Adicione equipamentos à cena antes de carregar exemplos.'); return;}
    const requestedType = example === 'motor' ? 'motor' : example === 'tank' ? 'tank' : 'roller';
    const compatible = objects.find((item) => item.id === targetId && (example === 'infinite' || (example === 'tank' ? item.type.toLowerCase().includes(requestedType) : item.type === requestedType)))
      ?? objects.find((item) => example === 'infinite' || (example === 'tank' ? item.type.toLowerCase().includes(requestedType) : item.type === requestedType));
    if (example !== 'infinite' && !compatible) {setStatus(`Não há equipamento compatível com o exemplo ${example}.`); return;}
    if (compatible) {setTargetId(compatible.id);}
    const source = example === 'infinite' ? JS_EXAMPLES.infinite : JS_EXAMPLES[example as keyof typeof JS_EXAMPLES].replace(/\.find\(\(object\) => object\.type === "motor"\)/, `.find((object) => object.id === "${compatible?.id}")`).replace(/\.find\(\(object\) => object\.type\.includes\("Tank"\)\)/, `.find((object) => object.id === "${compatible?.id}")`).replace(/\.filter\(\(object\) => object\.type === "roller"\)/, `.filter((object) => object.id === "${compatible?.id}")`);
    writeProgramming({ ...programmingRef.current, mode: 'javascript', javascript: source }); setTab('javascript');
    setStatus(example === 'infinite' ? 'Exemplo de segurança carregado. Executar demonstra o limite externo; Parar encerra o Worker.' : `Exemplo ${example} carregado como rascunho inerte; revise e pressione Executar.`);
  };

  const foreground = theme === 'dark' ? '#e8f1f7' : '#1b2b35';
  const surface = theme === 'dark' ? '#111b24' : '#fff';
  const selectStyle: React.CSSProperties = { ...buttonStyle(theme), color: foreground, backgroundColor: theme === 'dark' ? '#182630' : '#fff', colorScheme: theme, minHeight: 32, fontSize: 12 };
  const dragSplit = (event: React.PointerEvent<HTMLDivElement>) => {
    const host = event.currentTarget.parentElement;
    if (!host) {return;}
    const rect = host.getBoundingClientRect();
    const move = (pointer: PointerEvent) => setSplit(Math.max(25, Math.min(75, ((pointer.clientX - rect.left) / rect.width) * 100)));
    const done = () => {window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', done);};
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', done, { once: true });
  };
  const dragConsole = (event: React.PointerEvent<HTMLDivElement>) => {
    const startY = event.clientY; const start = consoleHeight;
    const move = (pointer: PointerEvent) => setConsoleHeight(Math.max(54, Math.min(260, start + startY - pointer.clientY)));
    const done = () => {window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', done);};
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', done, { once: true });
  };
  return <section aria-label="Programação 3D" data-testid="programming-3d-panel" style={{ position: 'absolute', inset: 0, zIndex: 8, display: isVisible ? 'flex' : 'none', flexDirection: 'column', minWidth: 0, minHeight: 0, padding: 8, color: foreground, background: 'transparent', pointerEvents: 'none' }}>
    <header style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', minHeight: 36, padding: '4px 6px', background: surface, border: '1px solid #607989', borderRadius: 6, boxShadow: '0 3px 12px #0005', pointerEvents: 'auto' }}><strong style={{ marginRight: 'auto', fontSize: 13 }}>Programação 3D</strong>{modelPreview && <><button type="button" aria-label="Aplicar prévia à cena" style={buttonStyle(theme, true)} onClick={() => {onApplyModel?.(modelPreview); setModelPreview(undefined); onModelPreview?.(undefined); setStatus('Modelo aplicado à cena; agora pode ser selecionado e editado visualmente.');}}>Aplicar à cena</button><button type="button" aria-label="Descartar prévia" style={buttonStyle(theme)} onClick={() => stop('Prévia descartada; a cena anterior foi mantida.')}>Descartar</button></>}<button type="button" title="Executar" aria-label="Executar" style={buttonStyle(theme)} onClick={run} disabled={!isVisible || !runtimeEnabled}>▶</button><button type="button" title="Parar e restaurar cena" aria-label="Parar" style={buttonStyle(theme)} onClick={() => stop()}>■</button><button type="button" title="Reiniciar" aria-label="Reiniciar" style={buttonStyle(theme)} onClick={run}>↻</button><button type="button" title="Validar" aria-label="Validar" style={buttonStyle(theme)} onClick={validate}>✓</button><button type="button" title="Formatar código" aria-label="Formatar" style={buttonStyle(theme)} onClick={format}>Formatar</button><details style={{ position: 'relative' }}><summary style={{ ...buttonStyle(theme), listStyle: 'none' }}>Exemplos ▾</summary><div style={{ position: 'absolute', zIndex: 10, top: '100%', right: 0, display: 'grid', minWidth: 180, padding: 5, background: surface, border: '1px solid #607989', boxShadow: '0 5px 18px #0008' }}>{([['robotArm', 'Braço robótico do zero'], ['forklift', 'Empilhadeira procedural'], ['inspectionRobot', 'Robô móvel de inspeção'], ['rollingMill', 'Laminador industrial'], ['industrialPlant', 'Planta industrial completa'], ['motor', 'Motor industrial'], ['tank', 'Tanque industrial'], ['rollers', 'Mesa de rolos'], ['infinite', 'Teste de loop infinito']] as const).map(([key, label]) => <button key={key} type="button" style={{ ...buttonStyle(theme), textAlign: 'left' }} onClick={() => loadExample(key)}>{label}</button>)}</div></details><button type="button" style={buttonStyle(theme)} onClick={() => setHelpOpen((open) => !open)}>Docs</button><button type="button" title="Maximizar código" aria-label="Maximizar código" style={buttonStyle(theme)} onClick={() => setLayoutMode(layoutMode === 'code' ? 'split' : 'code')}>▣</button><button type="button" title="Maximizar prévia" aria-label="Maximizar prévia" style={buttonStyle(theme)} onClick={() => setLayoutMode(layoutMode === 'preview' ? 'split' : 'preview')}>◫</button><button type="button" style={buttonStyle(theme)} onClick={() => {setSplit(50); setConsoleHeight(110); setConsoleCollapsed(false); setLayoutMode('split');}}>Restaurar layout</button><button type="button" style={buttonStyle(theme)} onClick={onClose} aria-label="Voltar ao editor visual">Editor visual</button></header>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '5px 0', padding: '4px 6px', background: surface, border: '1px solid #607989', borderRadius: 5, pointerEvents: 'auto' }}><label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>Modo<select aria-label="Modo de programação" value={programming.mode} onChange={(event) => {const mode = event.currentTarget.value as SceneProgrammingDraft['mode']; stop(); writeProgramming({ ...programmingRef.current, mode }); setTab(mode === 'declarative' ? 'json' : 'javascript');}} style={selectStyle}><option style={{ color: foreground, background: surface }} value="javascript">JavaScript controlado</option><option style={{ color: foreground, background: surface }} value="declarative" disabled={programming.constructionMode === 'scene'}>JSON declarativo</option></select></label><label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>Espaço<select aria-label="Espaço de programação" value={programming.constructionMode ?? 'existing'} onChange={(event) => {const constructionMode = event.currentTarget.value as NonNullable<SceneProgrammingDraft['constructionMode']>; stop(); const mode = constructionMode === 'scene' ? 'javascript' : programmingRef.current.mode; writeProgramming({ ...programmingRef.current, constructionMode, mode }); setTab(mode === 'declarative' ? 'json' : 'javascript');}} style={selectStyle}><option value="existing">Cena existente</option><option value="scene">Construir cena</option></select></label>{(programming.constructionMode ?? 'existing') === 'existing' && <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>Alvo<select aria-label="Equipamento alvo" value={targetId} onChange={(event) => setTargetId(event.currentTarget.value)} style={{ ...selectStyle, maxWidth: 260 }}>{objects.map((object) => <option style={{ color: foreground, background: surface }} key={object.id} value={object.id}>{object.name} · {object.id}</option>)}</select></label>}<span style={{ fontSize: 11 }}>API v{programming.apiVersion} · Simulação</span><span role="status" style={{ fontSize: 11, marginLeft: 'auto' }}>{status}</span></div>
    {helpOpen && <aside style={{ padding: 8, marginBottom: 5, background: surface, border: '1px solid #607989', fontSize: 12, pointerEvents: 'auto' }}>API segura: <code>scene.getObjects()</code>, <code>scene.setColor(id, &quot;#22c55e&quot;)</code>, <code>scene.animate(id, options)</code> e <code>console.log()</code>. Execução somente em Simulação; sem DOM, rede, PI ou APIs Grafana. Código salvo é rascunho inerte.</aside>}
    <div style={{ display: 'flex', flex: 1, minHeight: 0, minWidth: 0, gap: 0, pointerEvents: 'none' }}>
      {layoutMode !== 'preview' && <div style={{ display: 'flex', flexDirection: 'column', width: layoutMode === 'code' ? '100%' : `${split}%`, minWidth: 0, minHeight: 0, background: surface, border: '1px solid #607989', pointerEvents: 'auto' }}>
        <nav aria-label="Linguagens" style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap', padding: 5, borderBottom: '1px solid #607989' }}>{(['html', 'css', programming.mode === 'declarative' ? 'json' : 'javascript'] as CodeTab[]).map((name) => <button key={name} type="button" style={buttonStyle(theme, tab === name)} aria-pressed={tab === name} onClick={() => setTab(name)}>{name.toUpperCase()}</button>)}<label style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto', fontSize: 11 }}>Fonte<select aria-label="Tamanho da fonte" value={fontSize} onChange={(event) => setFontSize(Number(event.currentTarget.value))} style={{ ...selectStyle, minHeight: 26, padding: '2px 4px' }}>{[11, 12, 13, 14, 16, 18, 20].map((size) => <option key={size} style={{ color: foreground, background: surface }} value={size}>{size}px</option>)}</select></label><button type="button" aria-label="Quebra de linhas" aria-pressed={wrapLines} style={buttonStyle(theme, wrapLines)} onClick={() => setWrapLines((value) => !value)}>Quebra</button><small>{contents[tab].length}/{LIMITS[tab]}</small></nav>
        <div ref={editorHost} style={{ flex: 1, minHeight: 120, minWidth: 0, overflow: 'hidden' }} data-testid="programming-3d-editor">
          {isVisible && <CodeEditor key={tab} language={tab} value={contents[tab]} height={editorHeight} showLineNumbers onChange={(value) => update(tab, value ?? '')} onEditorDidMount={onEditorMount} monacoOptions={{ folding: true, lineNumbersMinChars: 3, scrollBeyondLastLine: false, fontFamily: 'Consolas, Monaco, monospace', fontSize, formatOnPaste: true, formatOnType: true, wordWrap: wrapLines ? 'on' : 'off', wrappingIndent: 'same', automaticLayout: true, ariaLabel: `Código ${tab.toUpperCase()}` }} />}
        </div>
      </div>}
      {layoutMode === 'split' && <div role="separator" aria-label="Redimensionar código e prévia" aria-orientation="vertical" onPointerDown={dragSplit} style={{ width: 8, flex: '0 0 8px', cursor: 'col-resize', background: theme === 'dark' ? '#526a79' : '#c8d3da', pointerEvents: 'auto' }} />}
      <div aria-label="Prévia da cena 3D" data-testid="programming-3d-preview" style={{ flex: 1, minWidth: 0, minHeight: 0, pointerEvents: 'none' }} />
    </div>
    <div role="separator" aria-label="Redimensionar console" onPointerDown={dragConsole} style={{ height: 5, flex: '0 0 5px', cursor: 'row-resize', background: theme === 'dark' ? '#526a79' : '#c8d3da', pointerEvents: 'auto' }} />
    <section aria-label="Console" style={{ height: consoleCollapsed ? 32 : consoleHeight, flex: `0 0 ${consoleCollapsed ? 32 : consoleHeight}px`, overflow: 'auto', padding: 7, background: surface, border: '1px solid #607989', fontFamily: 'monospace', fontSize: 12, pointerEvents: 'auto' }}><header style={{ display: 'flex', alignItems: 'center', gap: 8 }}><strong style={{ flex: 1 }}>Console</strong><button type="button" style={buttonStyle(theme)} onClick={() => setLogs([])}>Limpar</button><button type="button" aria-expanded={!consoleCollapsed} style={buttonStyle(theme)} onClick={() => setConsoleCollapsed((value) => !value)}>{consoleCollapsed ? 'Expandir' : 'Recolher'}</button></header>{!consoleCollapsed && (logs.length ? logs.map((log, index) => <div key={`${index}-${log.at}-${log.message}`}><time>{log.at}</time> [{log.level}] {log.message}</div>) : <div>{isWithinLimit ? 'Sem mensagens.' : 'Há conteúdo acima do limite permitido.'}</div>)}</section>
    <small style={{ alignSelf: 'flex-start', marginTop: 3, padding: '2px 5px', background: surface, fontSize: 10, pointerEvents: 'auto' }}>QuickJS/WASM em Worker terminável · API da cena versionada · sem DOM, Grafana, rede ou PI · HTML/CSS inertes</small>
  </section>;
}
