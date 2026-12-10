import type { DisplayDocument } from './displayDocument';
import type { DisplayElement } from './displayElement';
import type { DisplaySurface } from './displaySurface';
import type { PiPointBinding } from '../pi/piPointBinding';
import { generateId } from './ids';
import type { ProgrammingChartSettings } from '../programming/ProgrammingTypes';
import type { ProgrammingSipConfig } from '../programming/ProgrammingTypes';

export const PROGRAMMING_TYPE = 'programming' as const;

export interface ProgrammingQueryItem {
  name: string;
  binding: PiPointBinding;
  unit?: string;
}

export interface ProgrammingProperties extends Record<string, unknown>, ProgrammingChartSettings {
  html: string;
  css: string;
  javascript: string;
  lastValue?: boolean;
  transparentBackground?: boolean;
  query: ProgrammingQueryItem[];
  sip?: ProgrammingSipConfig;
}

export type ProgrammingElement = DisplayElement<typeof PROGRAMMING_TYPE, ProgrammingProperties>;

export interface CreateProgrammingOptions extends ProgrammingChartSettings {
  html: string;
  css: string;
  javascript: string;
  lastValue?: boolean;
  transparentBackground?: boolean;
  query?: ProgrammingQueryItem[];
  sip?: ProgrammingSipConfig;
  id?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  surface?: DisplaySurface;
  existingIds?: readonly string[];
  generateId?: () => string;
}

export function createProgramming(options: CreateProgrammingOptions): ProgrammingElement {
  const surface = options.surface;
  const width = Math.max(1, Math.min(options.width ?? 420, surface?.width ?? 420));
  const height = Math.max(1, Math.min(options.height ?? 260, surface?.height ?? 260));
  const generate = options.generateId ?? generateId;
  const existingIds = new Set(options.existingIds ?? []);
  let id = options.id ?? generate();
  while (existingIds.has(id)) id = generate();
  return {
    id,
    type: PROGRAMMING_TYPE,
    x: options.x ?? Math.max(0, ((surface?.width ?? width) - width) / 2),
    y: options.y ?? Math.max(0, ((surface?.height ?? height) - height) / 2),
    width,
    height,
    properties: {
      html: options.html,
      css: options.css,
      javascript: options.javascript,
      ...(options.mode === undefined ? {} : { mode: options.mode }),
      ...(options.chartFunction === undefined ? {} : { chartFunction: options.chartFunction }),
      lastValue: options.lastValue ?? true,
      ...(options.transparentBackground === undefined ? {} : { transparentBackground: options.transparentBackground }),
      query: (options.query ?? []).map((item) => ({ ...item, binding: { ...item.binding } })),
      ...(options.sip ? { sip: { ...options.sip, params: { ...(options.sip.params ?? {}) } } } : {}),
    },
  };
}

export function appendProgramming(document: DisplayDocument, element: ProgrammingElement): DisplayDocument {
  return { ...document, elements: [...document.elements, element] };
}
