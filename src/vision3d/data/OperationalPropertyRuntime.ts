import type { DataReadBinding, DataSample, OperationalPropertyDocument, OperationalPropertyPiBinding, OperationalPropertyValue, SceneDataMode, SceneObjectDocument } from '../scene/SceneDocument';

export interface OperationalPropertyReadRequest extends DataReadBinding {
  objectId: string;
  propertyId: string;
  axis?: 'x' | 'y' | 'z';
  binding: OperationalPropertyPiBinding;
}

export type OperationalPropertyRuntimeStatus = 'fixed' | 'simulated' | 'waiting' | 'valid' | 'uncertain' | 'unknown-quality' | 'bad-quality' | 'stale' | 'not-found' | 'no-communication' | 'access-denied' | 'timeout' | 'rate-limited' | 'conversion-error' | 'fallback' | 'initial';

export interface OperationalPropertyRuntimeValue {
  value: OperationalPropertyValue;
  status: OperationalPropertyRuntimeStatus;
  quality: DataSample['quality'];
  timestamp: string | null;
  unit?: string;
  source: 'fixed' | 'simulation' | 'pi' | 'fallback' | 'initial';
}

export type OperationalPropertyRuntimeState = Record<string, OperationalPropertyRuntimeValue>;

export function operationalPropertyStatusLabel(status: OperationalPropertyRuntimeStatus): string {
  const labels: Record<OperationalPropertyRuntimeStatus, string> = {
    fixed: 'Fixo', simulated: 'Simulado', waiting: 'Aguardando dados', valid: 'Válido', uncertain: 'Incerto',
    'unknown-quality': 'Qualidade desconhecida', 'bad-quality': 'Bad quality', stale: 'Desatualizado',
    'not-found': 'Tag sem dados', 'no-communication': 'Sem comunicação', 'access-denied': 'Acesso negado',
    timeout: 'Timeout', 'rate-limited': 'Rate limit', 'conversion-error': 'Conversão inválida',
    fallback: 'Valor alternativo', initial: 'Valor inicial',
  };
  return labels[status];
}

export function operationalPropertyRuntimeKey(objectId: string, propertyId: string): string {
  return `${objectId}\u0000${propertyId}`;
}

function fieldFor(objectId: string, propertyId: string, axis?: 'x' | 'y' | 'z'): string {
  return `operational-${encodeURIComponent(objectId)}-${propertyId}-${axis ?? 'value'}`;
}

export function getOperationalPropertyReadRequests(objects: readonly SceneObjectDocument[]): OperationalPropertyReadRequest[] {
  const requests: OperationalPropertyReadRequest[] = [];
  for (const object of objects) {
    for (const property of object.operationalProperties ?? []) {
      if (property.origin !== 'pi') {continue;}
      if (property.binding) {
        requests.push({ objectId: object.id, propertyId: property.id, field: fieldFor(object.id, property.id), source: property.binding.source, staleAfterMs: property.binding.staleAfterMs, refreshIntervalMs: property.binding.refreshIntervalMs, binding: property.binding });
      }
      for (const axis of ['x', 'y', 'z'] as const) {
        const binding = property.vectorBindings?.[axis];
        if (binding) {requests.push({ objectId: object.id, propertyId: property.id, axis, field: fieldFor(object.id, property.id, axis), source: binding.source, staleAfterMs: binding.staleAfterMs, refreshIntervalMs: binding.refreshIntervalMs, binding });}
      }
    }
  }
  return requests;
}

function numeric(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {return value;}
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {return parsed;}
  }
  return undefined;
}

function convertedScalar(property: OperationalPropertyDocument, binding: OperationalPropertyPiBinding, raw: unknown, axis?: 'x' | 'y' | 'z'): number | string | boolean | undefined {
  const mapped = binding.stateMap?.[String(raw)];
  if (mapped !== undefined) {return mapped;}
  if (property.type === 'text') {return String(raw).slice(0, 500);}
  if (property.type === 'enum') {return typeof raw === 'string' && property.options?.includes(raw) ? raw : undefined;}
  if (property.type === 'state') {return String(raw).slice(0, 120);}
  if (property.type === 'color') {return typeof raw === 'string' && /^#[0-9a-f]{6}$/i.test(raw) ? raw : undefined;}
  if (property.type === 'boolean') {
    if (typeof raw === 'boolean') {return raw;}
    const number = numeric(raw);
    return number === 0 ? false : number === 1 ? true : undefined;
  }
  const value = numeric(raw);
  if (value === undefined || (property.type === 'vector' && !axis)) {return undefined;}
  if (binding.operation === 'scale') {
    const inputRange = binding.inputMaximum! - binding.inputMinimum!;
    const outputRange = binding.outputMaximum! - binding.outputMinimum!;
    return Number.isFinite(inputRange) && inputRange !== 0 ? binding.outputMinimum! + ((value - binding.inputMinimum!) / inputRange) * outputRange : undefined;
  }
  let output = value;
  if (binding.operation === 'multiply') {output *= binding.factor;}
  else if (binding.operation === 'divide') {if (binding.factor === 0) {return undefined;} output /= binding.factor;}
  else if (binding.operation === 'linear') {output = output * binding.factor + binding.offset;}
  else if (binding.operation === 'clamp') {
    output = Math.min(binding.outputMaximum ?? property.maximum ?? Number.POSITIVE_INFINITY, Math.max(binding.outputMinimum ?? property.minimum ?? Number.NEGATIVE_INFINITY, output));
  }
  if (binding.operation !== 'clamp') {
    output = Math.min(binding.outputMaximum ?? property.maximum ?? Number.POSITIVE_INFINITY, Math.max(binding.outputMinimum ?? property.minimum ?? Number.NEGATIVE_INFINITY, output));
  }
  const decimals = binding.decimals;
  if (decimals !== undefined) {const factor = 10 ** decimals; output = Math.round(output * factor) / factor;}
  if (!Number.isFinite(output)) {return undefined;}
  if (property.type === 'number') {return output;}
  return output;
}

function invalidStatus(sample: DataSample | undefined, now: number, staleAfterMs: number): OperationalPropertyRuntimeStatus {
  if (!sample) {return 'waiting';}
  if (sample.quality === 'bad') {return 'bad-quality';}
  if (sample.updateState === 'stale') {return 'stale';}
  if (sample.updateState === 'error') {
    const error = (sample.error ?? '').toLocaleLowerCase();
    if (/\b401\b|\b403\b|unauthori[sz]ed|forbidden|access denied/.test(error)) {return 'access-denied';}
    if (/\b429\b|too many requests|rate limit/.test(error)) {return 'rate-limited';}
    if (/timeout|timed out|etimedout/.test(error)) {return 'timeout';}
    if (/not found|no match|tag inexistente/.test(error)) {return 'not-found';}
    return 'no-communication';
  }
  if (sample.updateState === 'no-data' || sample.value === null) {return 'not-found';}
  if (sample.timestamp) {
    const timestamp = Date.parse(sample.timestamp);
    const reference = Date.parse(sample.contextTimestamp ?? new Date(now).toISOString());
    if (!Number.isFinite(timestamp) || !Number.isFinite(reference) || reference - timestamp > staleAfterMs || timestamp - reference > 60_000) {return 'stale';}
  }
  return 'valid';
}

interface ResolvedBinding { value?: number | string | boolean; status: OperationalPropertyRuntimeStatus; quality: DataSample['quality']; timestamp: string | null; source: OperationalPropertyRuntimeValue['source']; unit?: string }

function resolveBinding(property: OperationalPropertyDocument, binding: OperationalPropertyPiBinding, sample: DataSample | undefined, previous: number | string | boolean | undefined, initial: number | string | boolean, now: number, axis?: 'x' | 'y' | 'z'): ResolvedBinding {
  const status = invalidStatus(sample, now, binding.staleAfterMs);
  if (sample && status === 'valid' && sample.value !== null) {
    const converted = convertedScalar(property, binding, sample.value, axis);
    if (converted !== undefined) {return { value: converted, status: sample.quality === 'good' ? 'valid' : sample.quality === 'uncertain' ? 'uncertain' : 'unknown-quality', quality: sample.quality, timestamp: sample.timestamp, source: 'pi', unit: sample.unit ?? binding.source.engineeringUnit };}
    return { status: 'conversion-error', quality: sample.quality, timestamp: sample.timestamp, source: 'pi', unit: sample.unit ?? binding.source.engineeringUnit };
  }
  if (binding.failurePolicy === 'hold-last' && previous !== undefined) {return { value: previous, status: 'stale', quality: sample?.quality ?? 'unknown', timestamp: sample?.timestamp ?? null, source: 'pi', unit: sample?.unit ?? binding.source.engineeringUnit };}
  if (binding.failurePolicy === 'fallback' && binding.fallback !== undefined) {return { value: binding.fallback, status: 'fallback', quality: sample?.quality ?? 'unknown', timestamp: sample?.timestamp ?? null, source: 'fallback', unit: sample?.unit ?? binding.source.engineeringUnit };}
  return { value: initial, status: sample ? status : 'waiting', quality: sample?.quality ?? 'unknown', timestamp: sample?.timestamp ?? null, source: 'initial', unit: sample?.unit ?? binding.source.engineeringUnit };
}

export function updateOperationalPropertyRuntime(
  objects: readonly SceneObjectDocument[], mode: SceneDataMode, samples: Readonly<Record<string, DataSample>>,
  previous: OperationalPropertyRuntimeState = {}, now = Date.now(),
): OperationalPropertyRuntimeState {
  const requests = getOperationalPropertyReadRequests(objects);
  const requestByTarget = new Map<string, OperationalPropertyReadRequest[]>();
  for (const request of requests) {
    const key = operationalPropertyRuntimeKey(request.objectId, request.propertyId);
    requestByTarget.set(key, [...(requestByTarget.get(key) ?? []), request]);
  }
  const next: OperationalPropertyRuntimeState = {};
  for (const object of objects) {
    for (const property of object.operationalProperties ?? []) {
      const key = operationalPropertyRuntimeKey(object.id, property.id);
      const old = previous[key];
      if (mode === 'simulation' || property.origin === 'simulation') {
        next[key] = { value: property.initialValue, status: 'simulated', quality: 'unknown', timestamp: null, source: 'simulation', unit: property.unit };
        continue;
      }
      if (property.origin !== 'pi') {
        next[key] = { value: property.initialValue, status: 'fixed', quality: 'unknown', timestamp: null, source: 'fixed', unit: property.unit };
        continue;
      }
      const propertyRequests = requestByTarget.get(key) ?? [];
      if (property.type !== 'vector') {
        const request = propertyRequests[0];
        const previousIsValid = old?.source === 'pi' && ['valid', 'uncertain', 'unknown-quality', 'stale'].includes(old.status);
        const resolved = request && property.binding ? resolveBinding(property, property.binding, samples[request.field], previousIsValid ? old.value as number | string | boolean : undefined, property.initialValue as number | string | boolean, now) : { value: property.initialValue as number | string | boolean, status: 'waiting' as const, quality: 'unknown' as const, timestamp: null, source: 'initial' as const };
        next[key] = { value: resolved.value ?? property.initialValue, status: resolved.status, quality: resolved.quality, timestamp: resolved.timestamp, source: resolved.source, unit: resolved.unit ?? property.unit };
        continue;
      }
      const initialVector = property.initialValue as { x: number; y: number; z: number };
      const oldVector = old?.value && typeof old.value === 'object' ? old.value as { x: number; y: number; z: number } : initialVector;
      const value = { ...oldVector };
      const results: ResolvedBinding[] = [];
      for (const request of propertyRequests) {
        const axis = request.axis!;
        const previousIsValid = old?.source === 'pi' && ['valid', 'uncertain', 'unknown-quality', 'stale'].includes(old.status);
        const resolved = resolveBinding(property, request.binding, samples[request.field], previousIsValid && old?.value && typeof old.value === 'object' ? (old.value as { x: number; y: number; z: number })[axis] : undefined, initialVector[axis], now, axis);
        if (typeof resolved.value === 'number') {value[axis] = resolved.value;}
        results.push(resolved);
      }
      const invalid = results.find((result) => result.status !== 'valid' && result.status !== 'uncertain' && result.status !== 'unknown-quality');
      next[key] = { value, status: invalid?.status ?? (results.length ? results[0].status : 'waiting'), quality: invalid?.quality ?? results[0]?.quality ?? 'unknown', timestamp: results.map((result) => result.timestamp).filter((item): item is string => Boolean(item)).sort().slice(-1)[0] ?? null, source: invalid?.source ?? results[0]?.source ?? 'initial', unit: results.find((result) => result.unit)?.unit ?? property.unit };
    }
  }
  return next;
}
