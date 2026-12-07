import RELEASE_SYNC from '@jitl/quickjs-wasmfile-release-sync';
import { newQuickJSWASMModuleFromVariant, type QuickJSContext, type QuickJSHandle, type QuickJSRuntime } from 'quickjs-emscripten-core';
import { parse } from '@babel/parser';
import { parseProgrammingRuntime, type RuntimeCommand } from './ProgrammingRuntime';
import { PROGRAMMING_LIMITS, PROGRAMMING_PROTOCOL_VERSION, type ProgrammingObjectSnapshot, type ProgrammingWorkerRequest, type ProgrammingWorkerResponse, type ProgrammingWorkerStart } from './ProgrammingWorkerProtocol';
import { parseCustomModel, type CustomModelDescription, type CustomModelNode, type ModelGeometryKind, type ModelMaterial } from './CustomModel';

const scope = self as unknown as { postMessage: (message: ProgrammingWorkerResponse) => void; onmessage: ((event: MessageEvent<ProgrammingWorkerRequest>) => void) | null };
const BOOTSTRAP = `(() => {
  const host = globalThis.__sceneBridge;
  delete globalThis.__sceneBridge;
  const call = (name, ...args) => {
    const response = JSON.parse(host(name, JSON.stringify(args)));
    if (!response.ok) throw new Error(response.error || 'Operação não permitida.');
    return response.value;
  };
  const scene = Object.freeze({
    apiVersion: 1,
    getObjects: () => call('getObjects'),
    getObject: (id) => call('getObject', id),
    setName: (id, value) => call('setName', id, value),
    setLabel: (id, value) => call('setLabel', id, value),
    setColor: (id, value) => call('setColor', id, value),
    setOpacity: (id, value) => call('setOpacity', id, value),
    setVisible: (id, value) => call('setVisible', id, value),
    setPosition: (id, value) => call('setPosition', id, value),
    setRotation: (id, value) => call('setRotation', id, value),
    setScale: (id, value) => call('setScale', id, value),
    animate: (id, options) => call('animate', id, options)
  });
  const model = Object.freeze({
    scene: (name) => call('modelScene', name),
    material: (options) => call('modelMaterial', options),
    group: (name, options = {}) => call('modelGroup', name, options),
    box: (options) => call('modelPrimitive', 'box', options),
    cylinder: (options) => call('modelPrimitive', 'cylinder', options),
    cone: (options) => call('modelPrimitive', 'cone', options),
    sphere: (options) => call('modelPrimitive', 'sphere', options),
    hemisphere: (options) => call('modelPrimitive', 'hemisphere', options),
    torus: (options) => call('modelPrimitive', 'torus', options),
    capsule: (options) => call('modelPrimitive', 'capsule', options),
    plane: (options) => call('modelPrimitive', 'plane', options),
    circle: (options) => call('modelPrimitive', 'circle', options),
    ring: (options) => call('modelPrimitive', 'ring', options),
    tube: (options) => call('modelPrimitive', 'tube', options),
    line: (options) => call('modelPrimitive', 'line', options),
    polygon: (options) => call('modelPrimitive', 'polygon', options),
    extrude: (options) => call('modelPrimitive', 'extrude', options),
    revolve: (options) => call('modelPrimitive', 'revolve', options),
    animate: (groupId, options) => call('modelAnimate', groupId, options)
  });
  const writeLog = (level, args) => {
    const text = args.slice(0, 5).map(value => {
      if (value === null) return 'null';
      const type = typeof value;
      return type === 'object' || type === 'function' ? '[valor]' : String(value);
    }).join(' ').slice(0, 240);
    call('log', level, text);
  };
  globalThis.scene = scene;
  globalThis.model = model;
  globalThis.console = Object.freeze({
    log: (...args) => writeLog('log', args),
    warn: (...args) => writeLog('warn', args),
    error: (...args) => writeLog('error', args)
  });
})();`;

function errorMessage(error: unknown): string {
  if (error instanceof Error) {return error.message.slice(0, 512);}
  if (error && typeof error === 'object') {
    const fields = error as Record<string, unknown>;
    const name = typeof fields.name === 'string' ? fields.name : 'Erro do interpretador';
    const message = typeof fields.message === 'string' ? fields.message : '';
    return `${name}${message ? `: ${message}` : ''}`.slice(0, 512);
  }
  return String(error).slice(0, 512);
}

type ProgrammingWorkerPayload<T = ProgrammingWorkerResponse> = T extends ProgrammingWorkerResponse ? Omit<T, 'version' | 'sessionId'> : never;
function send(sessionId: number, message: ProgrammingWorkerPayload): void {
  scope.postMessage({ version: PROGRAMMING_PROTOCOL_VERSION, sessionId, ...message } as ProgrammingWorkerResponse);
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {throw new Error('Esperado um objeto simples.');}
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {throw new Error('Somente objetos simples são aceitos.');}
  return value as Record<string, unknown>;
}

function rejectModuleSyntax(source: string): void {
  const ast = parse(source, { sourceType: 'script', errorRecovery: false, allowAwaitOutsideFunction: false });
  const pending: unknown[] = [ast.program];
  while (pending.length) {
    const node = pending.pop();
    if (!node || typeof node !== 'object') {continue;}
    const record = node as Record<string, unknown>;
    const type = record.type;
    const callee = record.callee as Record<string, unknown> | undefined;
    if (type === 'ImportDeclaration' || type === 'ImportExpression' || (type === 'CallExpression' && callee?.type === 'Import')) {
      throw new Error('Importações de módulos não são permitidas.');
    }
    Object.values(record).forEach((value) => {
      if (Array.isArray(value)) {pending.push(...value);}
      else if (value && typeof value === 'object') {pending.push(value);}
    });
  }
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {throw new Error(`${label} precisa ser um número finito.`);}
  return value;
}

function vector(value: unknown, property: 'position' | 'rotation' | 'scale'): { x: number; y: number; z: number } {
  const input = requireRecord(value);
  if (Object.keys(input).length !== 3 || !['x', 'y', 'z'].every((axis) => Object.prototype.hasOwnProperty.call(input, axis))) {throw new Error('Vetor deve conter apenas x, y e z.');}
  const result = { x: finite(input.x, 'x'), y: finite(input.y, 'y'), z: finite(input.z, 'z') };
  const max = property === 'position' ? 10_000 : property === 'rotation' ? Math.PI * 200 : 100;
  const min = property === 'scale' ? 0.05 : -max;
  if (Object.values(result).some((number) => number < min || number > max)) {throw new Error('Vetor fora do limite permitido.');}
  return result;
}

async function run(message: ProgrammingWorkerStart): Promise<void> {
  const { sessionId, source, objects } = message;
    if (!Number.isSafeInteger(sessionId) || typeof source !== 'string' || source.length > PROGRAMMING_LIMITS.sourceChars
    || !Array.isArray(objects) || objects.length > 500) {send(sessionId, { type: 'error', message: 'Mensagem inicial inválida ou acima do limite.' }); return;}
    if (objects.some((object) => !object || typeof object.id !== 'string' || typeof object.name !== 'string'
      || typeof object.type !== 'string' || !['position', 'rotation', 'scale'].every((key) => object[key as keyof ProgrammingObjectSnapshot]
        && typeof object[key as keyof ProgrammingObjectSnapshot] === 'object')
      || typeof object.color !== 'string' || typeof object.visible !== 'boolean')) {
      send(sessionId, { type: 'error', message: 'Snapshot de objetos inválido.' }); return;
    }

  const objectsById = new Map<string, ProgrammingObjectSnapshot>();
  objects.forEach((candidate) => {
    if (!candidate || typeof candidate.id !== 'string' || candidate.id.length > 100 || objectsById.has(candidate.id)) {throw new Error('Snapshot de objetos inválido.');}
    objectsById.set(candidate.id, candidate);
  });
  const commands: RuntimeCommand[] = [];
  const modelNodes: CustomModelNode[] = [];
  let modelName = 'Cena construída por código';
  const modeling = message.modeling === true;
  let logCount = 0;
  let logLimitWarned = false;
  const startedAt = Date.now();
  const deadline = startedAt + PROGRAMMING_LIMITS.executionMs;
  let instructionChecks = 0;
  let runtime: QuickJSRuntime | undefined;
  let context: QuickJSContext | undefined;
  const enqueue = (command: RuntimeCommand) => {
    if (commands.length >= PROGRAMMING_LIMITS.commands) {throw new Error(`Limite de ${PROGRAMMING_LIMITS.commands} comandos excedido.`);}
    commands.push(command);
  };
  const commandFor = (action: string, args: unknown[]): unknown => {
    if (action.startsWith('model')) {
      if (!modeling) {throw new Error('A API model.* está disponível somente em Construir cena.');}
      if (action === 'modelScene') {
        if (typeof args[0] !== 'string' || !String(args[0]).trim() || String(args[0]).length > 120) {throw new Error('O nome da cena precisa ter até 120 caracteres.');}
        modelName = String(args[0]).trim(); return true;
      }
      if (action === 'modelMaterial') {
        const input = requireRecord(args[0]);
        const allowed = ['color', 'metalness', 'roughness', 'opacity', 'emissive', 'emissiveIntensity'];
        if (Object.keys(input).some((key) => !allowed.includes(key))) {throw new Error('Propriedade de material desconhecida.');}
        const material: ModelMaterial = {
          color: typeof input.color === 'string' ? input.color : '#8796a0',
          metalness: input.metalness === undefined ? 0.35 : finite(input.metalness, 'Metalness'),
          roughness: input.roughness === undefined ? 0.55 : finite(input.roughness, 'Roughness'),
          opacity: input.opacity === undefined ? 1 : finite(input.opacity, 'Opacidade'),
          ...(input.emissive === undefined ? {} : { emissive: String(input.emissive) }),
          ...(input.emissiveIntensity === undefined ? {} : { emissiveIntensity: finite(input.emissiveIntensity, 'Emissividade') }),
        };
        return material;
      }
      if (action === 'modelAnimate') {
        const id = args[0]; const input = requireRecord(args[1]);
        const node = typeof id === 'string' ? modelNodes.find((item) => item.id === id) : undefined;
        if (!node || node.kind !== 'group' || node.animation || Object.keys(input).some((key) => !['property', 'axis', 'from', 'to', 'duration', 'repeat'].includes(key))) {throw new Error('Animação exige um grupo válido e opções autorizadas.');}
        if (!['position', 'rotation', 'scale'].includes(String(input.property)) || !['x', 'y', 'z'].includes(String(input.axis))) {throw new Error('Propriedade ou eixo da animação inválido.');}
        const from = finite(input.from, 'Valor inicial'); const to = finite(input.to, 'Valor final'); const durationMs = finite(input.duration, 'Duração');
        const repeat = input.repeat === undefined ? 'none' : input.repeat;
        if (durationMs < 250 || durationMs > 60_000 || !['none', 'loop', 'yoyo'].includes(String(repeat))) {throw new Error('Animação fora do orçamento.');}
        node.animation = { property: input.property as 'position' | 'rotation' | 'scale', axis: input.axis as 'x' | 'y' | 'z', from, to, durationMs, repeat: repeat as 'none' | 'loop' | 'yoyo' };
        return true;
      }
      if (modelNodes.length >= 256) {throw new Error('Orçamento de 256 nós de modelagem excedido.');}
      const group = action === 'modelGroup';
      const kind = group ? 'group' : 'mesh';
      const geometryKind = args[0] as ModelGeometryKind;
      const offset = group ? 0 : 1;
      const nameValue = group ? args[0] : (requireRecord(args[1]).name ?? geometryKind);
      const input = requireRecord(args[offset + (group ? 1 : 0)]);
      if (typeof nameValue !== 'string' || !nameValue.trim() || nameValue.length > 120) {throw new Error('Cada nó precisa de um nome com até 120 caracteres.');}
      const allowed = ['parent', 'position', 'rotation', 'scale', 'visible', 'material', 'width', 'height', 'depth', 'radius', 'radiusTop', 'radiusBottom', 'tube', 'segments', 'radialSegments', 'points'];
      if (Object.keys(input).some((key) => key !== 'name' && !allowed.includes(key))) {throw new Error('Opção de geometria ou transformação desconhecida.');}
      if (input.visible !== undefined && typeof input.visible !== 'boolean') {throw new Error('A visibilidade precisa ser booleana.');}
      const parentId = input.parent === undefined ? 'root' : input.parent;
      if (typeof parentId !== 'string' || (parentId !== 'root' && !modelNodes.some((node) => node.id === parentId && node.kind === 'group'))) {throw new Error('O grupo pai não existe ou não aceita filhos.');}
      const vectorValue = (key: string, fallback: { x: number; y: number; z: number }) => {
        if (input[key] === undefined) {return fallback;}
        return vector(input[key], key === 'rotation' ? 'rotation' : key === 'scale' ? 'scale' : 'position');
      };
      const id = `model-node-${modelNodes.length + 1}`;
      const node: CustomModelNode = {
        id, kind, name: nameValue.trim(), parentId,
        position: vectorValue('position', { x: 0, y: 0, z: 0 }),
        rotation: vectorValue('rotation', { x: 0, y: 0, z: 0 }),
        scale: vectorValue('scale', { x: 1, y: 1, z: 1 }),
        visible: input.visible === undefined ? true : input.visible as boolean,
        ...(group ? {} : {
          geometry: {
            kind: geometryKind,
            ...Object.fromEntries(['width', 'height', 'depth', 'radius', 'radiusTop', 'radiusBottom', 'tube', 'segments', 'radialSegments', 'points'].filter((key) => input[key] !== undefined).map((key) => [key, input[key]])),
          } as CustomModelNode['geometry'],
          material: (input.material && typeof input.material === 'object' ? input.material : { color: '#8796a0', metalness: 0.35, roughness: 0.55, opacity: 1 }) as ModelMaterial,
        }),
      };
      modelNodes.push(node);
      return id;
    }
    if (modeling && action !== 'log') {throw new Error('Em Construir cena use somente a API declarativa model.*.');}
    const id = args[0];
    if (typeof id !== 'string' || id.length > 100) {throw new Error('ID de equipamento inválido.');}
    const object = objectsById.get(id);
    if (!object) {throw new Error(`Equipamento não encontrado: ${id.slice(0, 100)}.`);}
    switch (action) {
      case 'getObject': return object;
      case 'setName': case 'setLabel': {
        const value = args[1];
        if (typeof value !== 'string' || !value.trim() || value.length > 160) {throw new Error('Nome/etiqueta deve ter de 1 a 160 caracteres.');}
        enqueue({ op: 'set', id, property: action === 'setLabel' ? 'label' : 'name', value: value.trim() }); return true;
      }
      case 'setColor': {
        const value = args[1];
        if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) {throw new Error('Cor deve usar #RRGGBB.');}
        enqueue({ op: 'set', id, property: 'color', value }); return true;
      }
      case 'setOpacity': {
        const value = finite(args[1], 'Opacidade');
        if (value < 0 || value > 1) {throw new Error('Opacidade deve estar entre 0 e 1.');}
        enqueue({ op: 'set', id, property: 'opacity', value }); return true;
      }
      case 'setVisible': {
        if (typeof args[1] !== 'boolean') {throw new Error('Visibilidade precisa ser booleana.');}
        enqueue({ op: 'set', id, property: 'visible', value: args[1] }); return true;
      }
      case 'setPosition': case 'setRotation': case 'setScale': {
        const property = action === 'setPosition' ? 'position' : action === 'setRotation' ? 'rotation' : 'scale';
        enqueue({ op: 'set', id, property, value: vector(args[1], property) }); return true;
      }
      case 'animate': {
        const options = requireRecord(args[1]);
        if (!Object.keys(options).every((key) => ['property', 'axis', 'from', 'to', 'duration'].includes(key))
          || Object.keys(options).length !== 5) {throw new Error('Animação aceita property, axis, from, to e duration.');}
        const property = options.property;
        const axis = options.axis;
        if ((property !== 'position' && property !== 'rotation' && property !== 'scale') || (axis !== 'x' && axis !== 'y' && axis !== 'z')) {throw new Error('Propriedade ou eixo de animação inválido.');}
        const from = finite(options.from, 'Valor inicial');
        const to = finite(options.to, 'Valor final');
        const durationMs = finite(options.duration, 'Duração');
        if (durationMs < 100 || durationMs > PROGRAMMING_LIMITS.animationMs) {throw new Error('Duração deve estar entre 100 e 10000 ms.');}
        const current = { ...object[property] };
        const fromValue = property === 'rotation' ? from * Math.PI / 180 : from;
        const toValue = property === 'rotation' ? to * Math.PI / 180 : to;
        current[axis] = fromValue;
        const target = { ...current, [axis]: toValue };
        enqueue({ op: 'set', id, property, value: vector(current, property) });
        enqueue({ op: 'animate', id, property, to: vector(target, property), durationMs });
        return true;
      }
      default: throw new Error('Método da API desconhecido.');
    }
  };

  try {
    rejectModuleSyntax(source);
    const quickjs = await newQuickJSWASMModuleFromVariant(RELEASE_SYNC);
    const quickRuntime = quickjs.newRuntime();
    runtime = quickRuntime;
    quickRuntime.setMemoryLimit(PROGRAMMING_LIMITS.memoryBytes);
    quickRuntime.setMaxStackSize(PROGRAMMING_LIMITS.stackBytes);
    quickRuntime.setInterruptHandler(() => Date.now() >= deadline || ++instructionChecks > PROGRAMMING_LIMITS.instructionChecks);
    context = quickRuntime.newContext();
    const bridge = context.newFunction('__sceneBridge', (actionHandle: QuickJSHandle, argsHandle: QuickJSHandle) => {
      if (context!.typeof(actionHandle) !== 'string' || context!.typeof(argsHandle) !== 'string') {return context!.newString(JSON.stringify({ ok: false, error: 'Mensagem de API malformada.' }));}
      let action: string;
      let args: unknown;
      try {
        action = context!.getString(actionHandle);
        const encodedArgs = context!.getString(argsHandle);
        if (encodedArgs.length > 4096) {throw new Error('Argumentos acima do limite.');}
        args = JSON.parse(encodedArgs) as unknown;
        if (!Array.isArray(args) || args.length > 8) {throw new Error('Argumentos inválidos.');}
        let value: unknown;
        if (action === 'getObjects') {value = modeling ? [] : objects.map(({ id, name, type, position, rotation, scale, color, visible }) => ({ id, name, type, position, rotation, scale, color, visible }));}
        else if (action === 'log') {
          if (args.length !== 2 || (args[0] !== 'log' && args[0] !== 'warn' && args[0] !== 'error') || typeof args[1] !== 'string') {throw new Error('Mensagem de console inválida.');}
          if (logCount < PROGRAMMING_LIMITS.logs) {send(sessionId, { type: 'log', level: args[0], message: args[1].slice(0, PROGRAMMING_LIMITS.logChars) }); logCount += 1;}
          else if (!logLimitWarned) {send(sessionId, { type: 'log', level: 'warn', message: `Limite de ${PROGRAMMING_LIMITS.logs} mensagens atingido.` }); logLimitWarned = true;}
          value = true;
        } else {value = commandFor(action, args);}
        return context!.newString(JSON.stringify({ ok: true, value }));
      } catch (error) {
        return context!.newString(JSON.stringify({ ok: false, error: errorMessage(error) }));
      }
    });
    context.setProp(context.global, '__sceneBridge', bridge);
    bridge.dispose();
    const bootstrap = context.evalCode(BOOTSTRAP, 'scene-api.js');
    if (bootstrap.error) {const text = errorMessage(context.dump(bootstrap.error)); bootstrap.error.dispose(); throw new Error(`API indisponível: ${text}`);}
    bootstrap.value.dispose();
    const execution = context.evalCode(source, 'user-program.js');
    if (execution.error) {const text = errorMessage(context.dump(execution.error)); execution.error.dispose(); throw new Error(text);}
    execution.value.dispose();
    let pendingJobs = 0;
    while (quickRuntime.hasPendingJob()) {
      const jobs = quickRuntime.executePendingJobs(50);
      if (jobs.error) {const text = errorMessage(context.dump(jobs.error)); jobs.dispose(); throw new Error(text);}
      pendingJobs += jobs.value;
      jobs.dispose();
      if (pendingJobs > 250) {throw new Error('Limite de microtarefas excedido.');}
      if (Date.now() >= deadline) {throw new Error('Tempo máximo de execução excedido.');}
    }
    const validated = parseProgrammingRuntime(JSON.stringify({ version: 1, commands }), objects);
    if (modeling) {
      const description: CustomModelDescription = parseCustomModel({ version: 1, name: modelName, nodes: modelNodes });
      send(sessionId, { type: 'model', description });
    } else if (validated.length) {send(sessionId, { type: 'commands', commands: validated });}
    send(sessionId, { type: 'done' });
  } catch (error) {
    send(sessionId, { type: 'error', message: errorMessage(error) });
  } finally {
    context?.dispose();
    runtime?.dispose();
  }
}

function validateSource(sessionId: number, source: unknown): void {
  if (!Number.isSafeInteger(sessionId) || typeof source !== 'string' || source.length > PROGRAMMING_LIMITS.sourceChars) {
    send(sessionId, { type: 'error', message: 'Código acima do limite ou mensagem inválida.' }); return;
  }
  try {
    rejectModuleSyntax(source);
    send(sessionId, { type: 'validated' });
  } catch (error) {
    send(sessionId, { type: 'error', message: errorMessage(error) });
  }
}

scope.onmessage = (event: MessageEvent<ProgrammingWorkerRequest>) => {
  const data = event.data;
  if (!data || data.version !== PROGRAMMING_PROTOCOL_VERSION) {return;}
  if (data.type === 'validate') {validateSource(data.sessionId, data.source); return;}
  if (data.type === 'start') {void run(data);}
};
