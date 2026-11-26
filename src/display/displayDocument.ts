import type { DisplaySchemaVersion } from './schemaVersion';
import type { DisplaySurface } from './displaySurface';
import type { DisplayElement } from './displayElement';
import type { CalculationDefinition } from '../calculations/calculationEngine';
import type { MiniSheetsDocument } from '../components/MiniSheets/miniSheetsDocument';
import type { ProgrammingDocument } from '../programming/ProgrammingTypes';
import type { DisplayTimeSelection } from '../time/timeRange';

export interface DisplayDocument {
  schemaVersion: DisplaySchemaVersion;
  id: string;
  name: string;
  surface: DisplaySurface;
  elements: DisplayElement[];
  calculations?: CalculationDefinition[];
  miniSheets?: MiniSheetsDocument;
  programming?: ProgrammingDocument;
  timeSelection?: Pick<DisplayTimeSelection, 'startExpression' | 'endExpression'>;
}
