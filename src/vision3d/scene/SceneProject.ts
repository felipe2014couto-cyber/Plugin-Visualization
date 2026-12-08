import { validateCustomModel, type CustomModelDescription } from '../programming/CustomModel';
import { createEmptyScene, type SceneDocument } from './SceneDocument';
import { deserializeScene, validateSceneDocument } from './SceneSerializer';

export const SCENE_PROJECT_VERSION = 1 as const;
export const SCENE_PROJECT_LIMITS = { scenes: 32, components: 200, serializedChars: 5_000_000, sourceChars: 32_000 } as const;

export interface CustomComponentDefinition {
  id: string;
  name: string;
  description: string;
  category: string;
  version: number;
  favorite?: boolean;
  source: string;
  definition: CustomModelDescription;
}

export interface SceneProjectDocument {
  projectVersion: typeof SCENE_PROJECT_VERSION;
  projectId?: string;
  activeSceneId: string;
  scenes: SceneDocument[];
  components: CustomComponentDefinition[];
}

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const boundedText = (value: unknown, limit: number) => typeof value === 'string' && value.length > 0 && value.length <= limit;

export function createSceneProject(scene: SceneDocument = createEmptyScene()): SceneProjectDocument {
  return { projectVersion: SCENE_PROJECT_VERSION, projectId: createSceneProjectId(), activeSceneId: scene.id, scenes: [scene], components: [] };
}

export function createSceneProjectId(): string {
  return `vision3d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function cloneSceneProjectForSaveAs(project: SceneProjectDocument): SceneProjectDocument {
  const copy = JSON.parse(JSON.stringify(project)) as SceneProjectDocument;
  copy.projectId = createSceneProjectId();
  return copy;
}

export function validateSceneProject(value: unknown): value is SceneProjectDocument {
  if (!record(value) || value.projectVersion !== SCENE_PROJECT_VERSION || !boundedText(value.activeSceneId, 120)
    || (value.projectId !== undefined && !boundedText(value.projectId, 120))) {return false;}
  if (!Array.isArray(value.scenes) || value.scenes.length < 1 || value.scenes.length > SCENE_PROJECT_LIMITS.scenes || !Array.isArray(value.components) || value.components.length > SCENE_PROJECT_LIMITS.components) {return false;}
  const sceneIds = new Set<string>();
  for (const scene of value.scenes) {
    if (!validateSceneDocument(scene) || sceneIds.has(scene.id)) {return false;}
    sceneIds.add(scene.id);
  }
  if (!sceneIds.has(value.activeSceneId as string)) {return false;}
  const componentIds = new Set<string>();
  for (const item of value.components) {
    if (!record(item) || !boundedText(item.id, 120) || componentIds.has(item.id as string)
      || !boundedText(item.name, 120) || typeof item.description !== 'string' || item.description.length > 1000
      || !boundedText(item.category, 80) || !Number.isSafeInteger(item.version) || Number(item.version) < 1
      || (item.favorite !== undefined && typeof item.favorite !== 'boolean')
      || typeof item.source !== 'string' || item.source.length > SCENE_PROJECT_LIMITS.sourceChars
      || !validateCustomModel(item.definition)) {return false;}
    componentIds.add(item.id as string);
  }
  return true;
}

export function serializeSceneProject(project: SceneProjectDocument): string {
  if (!validateSceneProject(project)) {throw new Error('Projeto inválido: cenas ou componentes não passaram pela validação.');}
  const json = JSON.stringify(project);
  if (json.length > SCENE_PROJECT_LIMITS.serializedChars) {throw new Error('O projeto excede o limite de 5 MB.');}
  return json;
}

/** Reads the project envelope or migrates a legacy single-scene JSON without executing its draft. */
export function deserializeSceneProject(json: string): SceneProjectDocument {
  if (json.length > SCENE_PROJECT_LIMITS.serializedChars) {throw new Error('O projeto excede o limite de 5 MB.');}
  let parsed: unknown;
  try {parsed = JSON.parse(json) as unknown;} catch {throw new Error('Projeto inválido: arquivo JSON malformado.');}
  if (record(parsed) && parsed.projectVersion === SCENE_PROJECT_VERSION) {
    if (!validateSceneProject(parsed)) {throw new Error('Projeto inválido: cenas ou componentes não passaram pela validação.');}
    return { ...parsed, projectId: parsed.projectId ?? createSceneProjectId() };
  }
  const scene = deserializeScene(json);
  return createSceneProject(scene);
}
