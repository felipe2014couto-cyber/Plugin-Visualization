import type { SceneObjectDocument } from '../scene/SceneDocument';
import type { RuntimeCommand } from './ProgrammingRuntime';

export const PROGRAMMING_PROTOCOL_VERSION = 1 as const;
export const PROGRAMMING_LIMITS = {
  sourceChars: 32_000,
  commands: 50,
  logs: 100,
  textChars: 160,
  animationMs: 10_000,
  logChars: 240,
  memoryBytes: 12 * 1024 * 1024,
  stackBytes: 512 * 1024,
  instructionChecks: 12_000,
  executionMs: 4_000,
} as const;

export type ProgrammingObjectSnapshot = Pick<SceneObjectDocument, 'id' | 'name' | 'type' | 'position' | 'rotation' | 'scale' | 'color' | 'visible'>;

export interface ProgrammingWorkerStart {
  version: typeof PROGRAMMING_PROTOCOL_VERSION;
  type: 'start';
  sessionId: number;
  source: string;
  objects: ProgrammingObjectSnapshot[];
  modeling?: boolean;
}

export interface ProgrammingWorkerValidate {
  version: typeof PROGRAMMING_PROTOCOL_VERSION;
  type: 'validate';
  sessionId: number;
  source: string;
}

export type ProgrammingWorkerRequest = ProgrammingWorkerStart | ProgrammingWorkerValidate;

export type ProgrammingWorkerResponse =
  | { version: typeof PROGRAMMING_PROTOCOL_VERSION; sessionId: number; type: 'log'; level: 'log' | 'warn' | 'error'; message: string }
  | { version: typeof PROGRAMMING_PROTOCOL_VERSION; sessionId: number; type: 'commands'; commands: RuntimeCommand[] }
  | { version: typeof PROGRAMMING_PROTOCOL_VERSION; sessionId: number; type: 'model'; description: unknown }
  | { version: typeof PROGRAMMING_PROTOCOL_VERSION; sessionId: number; type: 'done' }
  | { version: typeof PROGRAMMING_PROTOCOL_VERSION; sessionId: number; type: 'validated' }
  | { version: typeof PROGRAMMING_PROTOCOL_VERSION; sessionId: number; type: 'error'; message: string };
