export const PROGRAMMING_TYPE = 'programming' as const;

export interface ProgrammingChartSettings {
  mode?: 'html-graphics' | 'business-charts';
  chartFunction?: string;
}

export interface ProgrammingDocument extends ProgrammingChartSettings {
  type: typeof PROGRAMMING_TYPE;
  html: string;
  css: string;
  javascript: string;
  lastValue?: boolean;
  transparentBackground?: boolean;
  query?: ProgrammingQueryReference[];
  sip?: ProgrammingSipConfig;
}

export interface ProgrammingSipConfig {
  enabled: boolean;
  sql: string;
  maxRows?: number;
  params?: Record<string, unknown>;
  refreshMode?: 'manual' | 'display' | 'interval';
  refreshIntervalMs?: number;
}

export type ProgrammingSipStatus =
  | 'disabled'
  | 'checking'
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'running'
  | 'success'
  | 'error'
  | 'expired'
  | 'unavailable';

export interface ProgrammingSipContext {
  enabled: boolean;
  status: ProgrammingSipStatus;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  updatedAt?: string;
  stale?: boolean;
  message?: string;
}

export interface ProgrammingQueryReference {
  name: string;
  binding: {
    dataSourceUid: string;
    serverPath: string;
    pointName: string;
    webId?: string;
    pointType?: string;
  };
  unit?: string;
}

/** Dados enviados pela aplicação ao iframe, sem conceder acesso ao Grafana. */
export interface ProgrammingPiPointContext {
  name: string;
  value: unknown;
  samples?: Array<{ timestamp: number; value: number | string; quality?: Record<string, unknown> }>;
  timestamp?: string;
  unit?: string;
}

export const DEFAULT_PROGRAMMING_DOCUMENT: ProgrammingDocument = {
  type: PROGRAMMING_TYPE,
  html: '<div class="box">Motor ligado</div>',
  css: '.box {\n  color: #ffffff;\n  background: #b4167e;\n  padding: 12px 16px;\n  border-radius: 6px;\n  font: 600 18px sans-serif;\n}',
  javascript: '',
  sip: {
    enabled: false,
    sql: '',
    maxRows: 200,
    params: {},
    refreshMode: 'display',
    refreshIntervalMs: 60_000,
  },
};

export function createDefaultProgrammingDocument(): ProgrammingDocument {
  return {
    ...DEFAULT_PROGRAMMING_DOCUMENT,
    query: [],
    sip: {
      ...DEFAULT_PROGRAMMING_DOCUMENT.sip!,
      params: {},
    },
  };
}
