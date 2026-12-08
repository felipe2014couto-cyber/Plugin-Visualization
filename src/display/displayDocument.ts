import type { DisplaySchemaVersion } from './schemaVersion';
import type { DisplaySurface } from './displaySurface';
import type { DisplayElement } from './displayElement';
import type { CalculationDefinition } from '../calculations/calculationEngine';
import type { MiniSheetsDocument } from '../components/MiniSheets/miniSheetsDocument';
import type { ProgrammingDocument } from '../programming/ProgrammingTypes';
import type { DisplayTimeSelection } from '../time/timeRange';
import type { SceneProjectDocument } from '../vision3d/scene/SceneProject';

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
  /** Optional validated 3D project stored alongside the traditional display document. */
  vision3dProject?: SceneProjectDocument;
}
