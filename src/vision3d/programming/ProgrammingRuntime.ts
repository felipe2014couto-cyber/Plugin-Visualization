import type { SceneObjectDocument, Vector3Value } from '../scene/SceneDocument';
import { PROGRAMMING_LIMITS } from './ProgrammingWorkerProtocol';
export { PROGRAMMING_LIMITS } from './ProgrammingWorkerProtocol';

export type RuntimePatch = Partial<Pick<SceneObjectDocument, 'name' | 'position' | 'rotation' | 'scale' | 'color' | 'visible'>> & { opacity?: number; emissive?: string; emissiveIntensity?: number; label?: string };
export type RuntimeCommand =
  | { op: 'inspect'; id: string }
  | { op: 'set'; id: string; property: 'name'; value: string }
  | { op: 'set'; id: string; property: 'label'; value: string }
  | { op: 'set'; id: string; property: 'color'; value: string }
  | { op: 'set'; id: string; property: 'opacity'; value: number }
  | { op: 'set'; id: string; property: 'visible'; value: boolean }
  | { op: 'set'; id: string; property: 'position' | 'rotation' | 'scale'; value: Vector3Value }
  | { op: 'animate'; id: string; property: 'position' | 'rotation' | 'scale'; to: Vector3Value; durationMs: number }
  | { op: 'log'; message: string };

const VECTOR_KEYS = ['x', 'y', 'z'] as const;
const ownKeysAre = (value: Record<string, unknown>, allowed: string[]) => Object.keys(value).every((key) => allowed.includes(key));
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isVector = (value: unknown): value is Vector3Value => isRecord(value)
  && Object.keys(value).length === 3
  && VECTOR_KEYS.every((axis) => typeof value[axis] === 'number' && Number.isFinite(value[axis]));

function validateVector(value: unknown, property: 'position' | 'rotation' | 'scale'): value is Vector3Value {
  if (!isVector(value)) {return false;}
  const max = property === 'rotation' ? Math.PI * 200 : property === 'position' ? 10_000 : 100;
  const min = property === 'scale' ? 0.05 : -max;
  return VECTOR_KEYS.every((axis) => (value[axis] as number) >= min && (value[axis] as number) <= max);
}

export function parseProgrammingRuntime(source: string, objects: ReadonlyArray<Pick<SceneObjectDocument, 'id'>>): RuntimeCommand[] {
  if (source.length > PROGRAMMING_LIMITS.sourceChars) {throw new Error(`O programa excede ${PROGRAMMING_LIMITS.sourceChars} caracteres.`);}
  let parsed: unknown;
  try { parsed = JSON.parse(source); } catch { throw new Error('Use o formato declarativo JSON; JavaScript arbitrário não é executado.'); }
  if (!isRecord(parsed) || !ownKeysAre(parsed, ['version', 'commands']) || parsed.version !== 1 || !Array.isArray(parsed.commands)) {
    throw new Error('Documento inválido: esperado { "version": 1, "commands": [...] }.');
  }
  if (parsed.commands.length > PROGRAMMING_LIMITS.commands) {throw new Error(`Limite de ${PROGRAMMING_LIMITS.commands} comandos excedido.`);}
  const ids = new Set(objects.map((object) => object.id));
  let logCount = 0;
  let animationCount = 0;
  const animatedProperties = new Set<string>();
  const commands: RuntimeCommand[] = [];

  for (const [index, candidate] of parsed.commands.entries()) {
    const fail = (): never => {throw new Error(`Comando ${index + 1} inválido ou não permitido.`);};
    if (!isRecord(candidate) || typeof candidate.op !== 'string') {fail();}
    if (candidate.op === 'inspect') {
      if (!ownKeysAre(candidate, ['op', 'id']) || typeof candidate.id !== 'string' || candidate.id.length > 100 || !ids.has(candidate.id)) {fail();}
      commands.push({ op: 'inspect', id: candidate.id });
      continue;
    }
    if (candidate.op === 'log') {
      if (!ownKeysAre(candidate, ['op', 'message']) || typeof candidate.message !== 'string' || candidate.message.length > PROGRAMMING_LIMITS.textChars || ++logCount > PROGRAMMING_LIMITS.logs) {fail();}
      commands.push({ op: 'log', message: candidate.message });
      continue;
    }
    if (candidate.op !== 'set' && candidate.op !== 'animate') {fail();}
    if (typeof candidate.id !== 'string' || candidate.id.length > 100 || !ids.has(candidate.id)) {fail();}
    if (candidate.op === 'set') {
      if (typeof candidate.property !== 'string') {fail();}
      switch (candidate.property) {
        case 'name':
          if (!ownKeysAre(candidate, ['op', 'id', 'property', 'value']) || typeof candidate.value !== 'string' || !candidate.value.trim() || candidate.value.length > PROGRAMMING_LIMITS.textChars) {fail();}
          commands.push({ op: 'set', id: candidate.id, property: 'name', value: candidate.value.trim() }); break;
        case 'label':
          if (!ownKeysAre(candidate, ['op', 'id', 'property', 'value']) || typeof candidate.value !== 'string' || !candidate.value.trim() || candidate.value.length > PROGRAMMING_LIMITS.textChars) {fail();}
          commands.push({ op: 'set', id: candidate.id, property: 'label', value: candidate.value.trim() }); break;
        case 'color':
          if (!ownKeysAre(candidate, ['op', 'id', 'property', 'value']) || typeof candidate.value !== 'string' || !/^#[0-9a-f]{6}$/i.test(candidate.value)) {fail();}
          commands.push({ op: 'set', id: candidate.id, property: 'color', value: candidate.value }); break;
        case 'opacity':
          if (!ownKeysAre(candidate, ['op', 'id', 'property', 'value']) || typeof candidate.value !== 'number' || !Number.isFinite(candidate.value) || candidate.value < 0 || candidate.value > 1) {fail();}
          commands.push({ op: 'set', id: candidate.id, property: 'opacity', value: candidate.value }); break;
        case 'visible':
          if (!ownKeysAre(candidate, ['op', 'id', 'property', 'value']) || typeof candidate.value !== 'boolean') {fail();}
          commands.push({ op: 'set', id: candidate.id, property: 'visible', value: candidate.value }); break;
        case 'position': case 'rotation': case 'scale':
          if (!ownKeysAre(candidate, ['op', 'id', 'property', 'value']) || !validateVector(candidate.value, candidate.property)) {fail();}
          commands.push({ op: 'set', id: candidate.id, property: candidate.property, value: { ...candidate.value } }); break;
        default: fail();
      }
      continue;
    }
    if (!ownKeysAre(candidate, ['op', 'id', 'property', 'to', 'durationMs'])
      || !['position', 'rotation', 'scale'].includes(String(candidate.property))
      || !validateVector(candidate.to, candidate.property as 'position' | 'rotation' | 'scale')
      || typeof candidate.durationMs !== 'number' || !Number.isFinite(candidate.durationMs)
      || candidate.durationMs < 100 || candidate.durationMs > PROGRAMMING_LIMITS.animationMs
      || ++animationCount > 3
      || animatedProperties.has(`${candidate.id}:${candidate.property}`)) {fail();}
    animatedProperties.add(`${candidate.id}:${candidate.property}`);
    commands.push({ op: 'animate', id: candidate.id, property: candidate.property as 'position' | 'rotation' | 'scale', to: { ...candidate.to }, durationMs: candidate.durationMs });
  }
  return commands;
}

export function patchForSet(command: Extract<RuntimeCommand, { op: 'set' }>): RuntimePatch {
  return { [command.property]: command.value } as RuntimePatch;
}

export function interpolateVector(from: Vector3Value, to: Vector3Value, progress: number): Vector3Value {
  const t = Math.max(0, Math.min(1, progress));
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, z: from.z + (to.z - from.z) * t };
}
