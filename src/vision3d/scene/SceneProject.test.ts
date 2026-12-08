import { createEmptyScene, createSceneObject } from './SceneDocument';
import { cloneSceneProjectForSaveAs, createSceneProject, deserializeSceneProject, serializeSceneProject, validateSceneProject, type CustomComponentDefinition } from './SceneProject';

const model = { version: 1 as const, name: 'Pilar', nodes: [{ id: 'n1', kind: 'mesh' as const, name: 'Corpo', parentId: 'root', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, geometry: { kind: 'box' as const, width: 1, height: 2, depth: 1 }, material: { color: '#718797', metalness: 0.5, roughness: 0.4, opacity: 1 } }] };
const component: CustomComponentDefinition = { id: 'component-1', name: 'Pilar', description: 'Pilar estrutural', category: 'Estruturas', version: 1, favorite: true, source: 'model.scene("Pilar");', definition: model };

describe('project document', () => {
  it('round trips multiple independent scenes and inert custom component definitions', () => {
    const first = createEmptyScene(); first.name = 'Cena A';
    const customObject = createSceneObject('motor', 1); customObject.id = 'custom-pillar'; customObject.customModel = model; customObject.bindings = []; customObject.parameters = {};
    first.objects = [customObject];
    const second = createEmptyScene(); second.id = 'scene-b'; second.name = 'Cena B';
    second.programming = { version: 1, apiVersion: 1, mode: 'javascript', constructionMode: 'scene', html: '', css: '', javascript: 'throw new Error("inert")', declarative: '' };
    const project = { ...createSceneProject(first), activeSceneId: second.id, scenes: [first, second], components: [component] };
    expect(validateSceneProject(project)).toBe(true);
    const restored = deserializeSceneProject(serializeSceneProject(project));
    expect(restored).toEqual(project);
    expect(restored.scenes[0].objects[0].customModel).toEqual(model);
    expect(restored.scenes[1].programming?.javascript).toContain('inert');
  });

  it('migrates a legacy single scene into a one-scene project', () => {
    const scene = createEmptyScene(); scene.name = 'Legada';
    const restored = deserializeSceneProject(JSON.stringify(scene));
    expect(restored.scenes).toHaveLength(1);
    expect(restored.scenes[0]).toEqual(scene);
    expect(restored.activeSceneId).toBe(scene.id);
  });

  it('assigns a new project identity to Save As copies without mutating the original', () => {
    const original = createSceneProject(createEmptyScene());
    const copy = cloneSceneProjectForSaveAs(original);
    expect(copy.projectId).not.toBe(original.projectId);
    expect(copy.scenes).toEqual(original.scenes);
    expect(copy).not.toBe(original);
    expect(original.projectId).not.toBe(copy.projectId);
  });

  it('rejects duplicate IDs, broken active-scene references, and oversized source', () => {
    const scene = createEmptyScene();
    const invalid = { ...createSceneProject(scene), scenes: [scene, { ...scene }] };
    expect(validateSceneProject(invalid)).toBe(false);
    expect(() => deserializeSceneProject(JSON.stringify({ ...createSceneProject(scene), activeSceneId: 'missing' }))).toThrow('Projeto inválido');
    expect(validateSceneProject({ ...createSceneProject(scene), components: [{ ...component, source: 'x'.repeat(32_001) }] })).toBe(false);
  });
});
