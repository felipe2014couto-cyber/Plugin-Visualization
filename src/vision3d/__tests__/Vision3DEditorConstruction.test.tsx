import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createEmptyScene, createSceneObject, type SceneObjectDocument } from '../scene/SceneDocument';
import { serializeScene } from '../scene/SceneSerializer';
import { createSceneProject, deserializeSceneProject, serializeSceneProject, type CustomComponentDefinition, type SceneProjectDocument } from '../scene/SceneProject';
import { getProjectDraftKey, serializeProjectDraftEnvelope } from '../scene/ProjectDraftPersistence';

jest.setTimeout(30_000);

let mockPlacement: SceneObjectDocument | undefined;
let mockSceneEngineCallbacks: { onCamera: (position: { x: number; y: number; z: number }, target: { x: number; y: number; z: number }, projection: 'perspective' | 'orthographic', zoom: number, settled?: boolean) => void } | undefined;
const originalRequestAnimationFrame = window.requestAnimationFrame;
const originalCancelAnimationFrame = window.cancelAnimationFrame;

jest.mock('../engine/SceneEngine', () => {
  const mockEngine = {
    setQualityProfile: jest.fn(), setTransformMode: jest.fn(), setTransformSpace: jest.fn(), setSnapping: jest.fn(),
    setAreaSelectionEnabled: jest.fn(), setAreaSelectionMode: jest.fn(), setPipeToolActive: jest.fn(), setActive: jest.fn(), setEditMode: jest.fn(), setSimulation: jest.fn(), setScene: jest.fn(),
    setSceneStructure: jest.fn(), add: jest.fn(), select: jest.fn(), selectMany: jest.fn(), update: jest.fn(),
    remove: jest.fn(), dispose: jest.fn(), clearRuntimeOverrides: jest.fn(), centerCamera: jest.fn(), resetCamera: jest.fn(), frameSelection: jest.fn(),
    setShadows: jest.fn(), setHelpers: jest.fn(), setEnvironment: jest.fn(), setGridSettings: jest.fn(), setPortSnapOptions: jest.fn(), getDiagnostics: jest.fn(() => ({ fps: 0, frameTimeMs: 0, objectCount: 0, drawCalls: 0, triangles: 0, geometries: 0, materials: 0 })),
    setStandardView: jest.fn(), getCameraView: jest.fn((id, name) => ({ id, name, projection: 'perspective', position: { x: 8, y: 7, z: 10 }, target: { x: 0, y: 0, z: 0 }, zoom: 1 })), restoreCameraView: jest.fn(), frameScene: jest.fn(), getPlacementOverlaps: jest.fn(() => []),
    setPipes: jest.fn(), setBehaviorOverrides: jest.fn(), setBehaviorTargetOverrides: jest.fn(), setOperationalRuntime: jest.fn(), setPipePreview: jest.fn(), clearPipePreview: jest.fn(), getWorldPortPosition: jest.fn(), getWorkPlanePoint: jest.fn(() => ({ x: 1, y: 0, z: 2 })),
    startPlacement: jest.fn(), updatePlacementAt: jest.fn(), confirmPlacement: jest.fn(), cancelPlacement: jest.fn(),
    getWorldBounds: jest.fn(() => []), getOverlayPosition: jest.fn(), getPortOverlayPosition: jest.fn(),
  };
  return { SceneEngine: { create: (_host: unknown, _scene: unknown, callbacks: typeof mockSceneEngineCallbacks) => { mockSceneEngineCallbacks = callbacks; return mockEngine; } }, __mockEngine: mockEngine };
});
jest.mock('../../pi/PiPointSearch', () => ({ PiPointSearch: () => null }));

import { Vision3DEditor } from '../components/Vision3DEditor';
const { __mockEngine: mockEngine } = jest.requireMock('../engine/SceneEngine') as { __mockEngine: Record<string, jest.Mock> };
const readSavedProject = () => {
  const key = Object.keys(localStorage).find((item) => item.startsWith('aperam-visualization-3d-draft:'));
  const draft = key ? JSON.parse(localStorage.getItem(key)!) as { project?: unknown } : undefined;
  return deserializeSceneProject(JSON.stringify(draft?.project ?? JSON.parse(localStorage.getItem('pims-vision-3d-scene-v1')!)));
};

describe('Vision3DEditor construction interactions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    window.requestAnimationFrame = jest.fn(() => 1) as unknown as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = jest.fn() as unknown as typeof window.cancelAnimationFrame;
    mockPlacement = undefined;
    mockSceneEngineCallbacks = undefined;
    mockEngine.startPlacement.mockImplementation((document) => { mockPlacement = document; });
    mockEngine.updatePlacementAt.mockImplementation(() => ({ ...mockPlacement!, position: { x: 1, y: 0.4, z: 2 } }));
    mockEngine.confirmPlacement.mockImplementation(() => ({ ...mockPlacement!, position: { x: 1, y: 0.4, z: 2 } }));
    if (!(globalThis as any).ResizeObserver) {
      (globalThis as any).ResizeObserver = class { observe() {} disconnect() {} };
    }
    localStorage.setItem('pims-vision-3d-scene-v1', serializeScene(createEmptyScene()));
  });
  afterEach(() => {
    cleanup();
    window.requestAnimationFrame = originalRequestAnimationFrame;
    window.cancelAnimationFrame = originalCancelAnimationFrame;
  });

  it('previews a dragged equipment and records one insertion only after drop', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    const equipment = await screen.findByTitle(/Carcaça voluta/);
    const dataTransfer = { effectAllowed: '', types: [] as string[], data: new Map<string, string>(), setData(type: string, value: string) { this.types.push(type); this.data.set(type, value); }, getData(type: string) { return this.data.get(type) ?? ''; } };
    fireEvent.dragStart(equipment, { dataTransfer });
    expect(mockEngine.startPlacement).toHaveBeenCalledTimes(1);
    expect(mockEngine.add).not.toHaveBeenCalled();
    const viewport = screen.getByRole('region', { name: 'Viewport 3D' });
    fireEvent.dragOver(viewport, { dataTransfer, clientX: 400, clientY: 300 });
    expect(await screen.findByText(/Prévia fantasma/)).toBeInTheDocument();
    expect(mockEngine.updatePlacementAt).toHaveBeenCalled();
    expect(mockEngine.add).not.toHaveBeenCalled();
    fireEvent.drop(viewport, { dataTransfer, clientX: 400, clientY: 300 });
    expect(mockEngine.confirmPlacement).toHaveBeenCalledTimes(1);
    expect(mockEngine.add).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Desfazer' })).not.toBeDisabled();
  });

  it('keeps the click-to-add library workflow available', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    const equipment = await screen.findByTitle(/Carcaça voluta/);
    fireEvent.click(equipment);
    expect(mockEngine.add).toHaveBeenCalledTimes(1);
  });

  it('edits an instance-scoped operational property and saves its typed definition', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(await screen.findByTitle(/Carcaça voluta/));
    fireEvent.click(screen.getByText(/Propriedades operacionais/));
    fireEvent.click(screen.getByRole('button', { name: '＋ Adicionar propriedade' }));
    const type = screen.getByRole('combobox', { name: 'Tipo da propriedade property-1' });
    fireEvent.change(type, { target: { value: 'number' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da propriedade property-1' }), { target: { value: 'Temperatura' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Valor inicial Temperatura' }), { target: { value: '63' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Unidade', exact: true }), { target: { value: '°C' } });
    await waitFor(() => {
      const property = readSavedProject().scenes[0].objects[0].operationalProperties?.[0];
      expect(property).toMatchObject({ name: 'Temperatura', type: 'number', initialValue: 63, unit: '°C', origin: 'fixed' });
    });
  });

  it('creates a persisted operational rule from the inspector and applies only runtime overrides', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(await screen.findByTitle(/Carcaça voluta/));
    fireEvent.click(screen.getByText(/Propriedades operacionais/));
    fireEvent.click(screen.getByRole('button', { name: '＋ Adicionar propriedade' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da propriedade property-1' }), { target: { value: 'Temperatura' } });
    fireEvent.click(screen.getByText(/Comportamentos/));
    fireEvent.click(screen.getByRole('button', { name: '＋ Nova regra' }));
    fireEvent.change(screen.getByDisplayValue('Nova regra'), { target: { value: 'Temperatura alta' } });
    await waitFor(() => {
      const saved = readSavedProject().scenes[0].objects[0];
      expect(saved.behaviorRules).toHaveLength(1);
      expect(saved.behaviorRules?.[0]).toMatchObject({ name: 'Temperatura alta', enabled: true, condition: { kind: 'comparison', propertyId: 'property-1' }, actions: [{ target: 'equipment', attribute: 'color' }] });
    });
    await waitFor(() => expect(mockEngine.setBehaviorOverrides).toHaveBeenCalled());
  });

  it('creates a data-driven animation from the inspector and persists only its definition', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(await screen.findByTitle(/Carcaça voluta/));
    fireEvent.click(screen.getByText(/Propriedades operacionais/));
    fireEvent.click(screen.getByRole('button', { name: '＋ Adicionar propriedade' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Nome da propriedade property-1' }), { target: { value: 'Velocidade' } });
    fireEvent.click(screen.getByText(/^Animações ·/));
    fireEvent.click(screen.getByRole('button', { name: '＋ Nova animação' }));
    fireEvent.change(screen.getByDisplayValue('Nova animação'), { target: { value: 'Eixo' } });
    await waitFor(() => {
      const saved = readSavedProject().scenes[0].objects[0];
      expect(saved.animations).toHaveLength(1);
      expect(saved.animations?.[0]).toMatchObject({ name: 'Eixo', enabled: true, type: 'continuous-rotation', source: 'property', sourcePropertyId: 'property-1', unit: 'rpm', target: 'equipment' });
      expect(JSON.stringify(saved.animations)).not.toContain('elapsedSeconds');
    });
    expect(mockEngine.setOperationalRuntime).toHaveBeenCalled();
  });

  it('configures and persists a multi-stop color animation from the shared inspector', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(await screen.findByTitle(/Carcaça voluta/));
    fireEvent.click(screen.getByText(/^Animações ·/));
    fireEvent.click(screen.getByRole('button', { name: '＋ Nova animação' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Tipo' }), { target: { value: 'color' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar ponto' }));
    fireEvent.change(screen.getByLabelText('Cor 2 Nova animação'), { target: { value: '#22aa77' } });
    await waitFor(() => {
      const saved = readSavedProject().scenes[0].objects[0];
      expect(saved.animations?.[0]).toMatchObject({ type: 'color', inputMinimum: 0, inputMaximum: 100, colorStops: [{ value: 0, color: '#204dff' }, { value: 50, color: '#22aa77' }, { value: 100, color: '#ff3b30' }] });
    });
  });

  it('uses a compact two-column library and a contextual empty-scene inspector', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    expect(screen.getByTestId('vision3d-equipment-grid')).toHaveStyle({ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 88px), 1fr))' });
    expect(screen.getByLabelText('Categoria de equipamentos')).toHaveStyle({ colorScheme: 'dark', color: '#dce5ec' });
    expect(screen.getByRole('option', { name: 'Todas' })).toHaveStyle({ color: '#dce5ec', backgroundColor: '#17232c' });
    expect(screen.getByTestId('vision3d-scene-summary')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Editor de conexões' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Editor de tubulações' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Velocidade da linha')).not.toBeInTheDocument();
  });

  it('separates native, custom, and favorite library entries and persists custom favorites', async () => {
    const model = { version: 1 as const, name: 'Pórtico', nodes: [{ id: 'beam', kind: 'mesh' as const, name: 'Viga', parentId: 'root', position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, geometry: { kind: 'box' as const, width: 2, height: 0.2, depth: 0.2 }, material: { color: '#718797', metalness: 0.4, roughness: 0.5, opacity: 1 } }] };
    const component: CustomComponentDefinition = { id: 'component-portal', name: 'Pórtico teste', description: 'Estrutura de teste', category: 'Estruturas', version: 1, source: '', definition: model };
    const project = { ...createSceneProject(createEmptyScene()), components: [component] };
    render(<Vision3DEditor theme="dark" initialProject={project} />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Nativos' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Inserir componente Pórtico teste' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Personalizados' }));
    expect(await screen.findByRole('button', { name: 'Inserir componente Pórtico teste' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar aos favoritos: Pórtico teste' }));
    const scopedDraftKey = getProjectDraftKey('context-unavailable');
    await waitFor(() => {
      const savedDraft = JSON.parse(localStorage.getItem(scopedDraftKey) ?? '{}') as { project?: unknown };
      expect(deserializeSceneProject(JSON.stringify(savedDraft.project)).components[0].favorite).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Favoritos' }));
    expect(screen.getByRole('button', { name: 'Inserir componente Pórtico teste' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Nativos' }));
    expect(screen.queryByRole('button', { name: 'Inserir componente Pórtico teste' })).not.toBeInTheDocument();
    expect(screen.getByTestId('vision3d-equipment-grid')).toBeInTheDocument();
  });

  it('keeps a contextual conflict draft intact while forwarding edits of the server scene to the host document', async () => {
    const serverScene = createEmptyScene(); serverScene.name = 'Versão servidor';
    const serverProject = createSceneProject(serverScene);
    const staleProject = { ...serverProject, scenes: [{ ...serverScene, name: 'Rascunho recuperável' }] };
    const context = 'org-1-user-2'; const uid = 'dashboard-test';
    const draftKey = getProjectDraftKey(context, uid);
    localStorage.setItem(draftKey, serializeProjectDraftEnvelope(staleProject, 4, 'different-server-baseline'));
    const onProjectChange = jest.fn();

    render(<Vision3DEditor theme="dark" initialProject={serverProject} onProjectChange={onProjectChange} storageContextKey={context} dashboardUid={uid} serverVersion={5} />);
    await waitFor(() => expect(screen.getByText(/Conflito: a versão contextual/)).toBeInTheDocument());
    const sceneName = screen.getByLabelText('Nome da cena');
    fireEvent.change(sceneName, { target: { value: 'Edição após conflito' } });
    await waitFor(() => expect(onProjectChange).toHaveBeenLastCalledWith(expect.objectContaining({ scenes: [expect.objectContaining({ name: 'Edição após conflito' })] })));
    expect(JSON.parse(localStorage.getItem(draftKey)!).project.scenes[0].name).toBe('Rascunho recuperável');
    expect(onProjectChange).toHaveBeenLastCalledWith(expect.objectContaining({ scenes: [expect.objectContaining({ name: 'Edição após conflito' })] }));
  });

  it('keeps edits made during a save when the server version confirms that save', async () => {
    const serverScene = createEmptyScene(); serverScene.name = 'Cena confirmada';
    const serverProject = createSceneProject(serverScene);
    const context = 'save-session'; const uid = 'saved-dashboard';
    const onProjectChange = jest.fn();
    const view = render(<Vision3DEditor theme="dark" initialProject={serverProject} onProjectChange={onProjectChange} storageContextKey={context} dashboardUid={uid} serverVersion={3} />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Nome da cena'), { target: { value: 'Edição durante POST' } });
    await waitFor(() => expect(onProjectChange).toHaveBeenLastCalledWith(expect.objectContaining({ scenes: [expect.objectContaining({ name: 'Edição durante POST' })] })));
    fireEvent.click(screen.getByTitle(/Carcaça voluta/));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Desfazer' })).not.toBeDisabled());
    const cameraPosition = { x: 9, y: 8, z: 11 };
    act(() => mockSceneEngineCallbacks?.onCamera(cameraPosition, { x: 0, y: 0.7, z: 0 }, 'perspective', 1, true));
    await waitFor(() => expect(onProjectChange.mock.calls[onProjectChange.mock.calls.length - 1][0].scenes[0].camera.position).toEqual(cameraPosition));

    view.rerender(<Vision3DEditor theme="dark" initialProject={serverProject} onProjectChange={onProjectChange} storageContextKey={context} dashboardUid={uid} serverVersion={4} />);

    await waitFor(() => expect(screen.getByLabelText('Nome da cena')).toHaveValue('Edição durante POST'));
    expect(screen.queryByText(/Conflito: a versão contextual/)).not.toBeInTheDocument();
    const draft = JSON.parse(localStorage.getItem(getProjectDraftKey(context, uid))!) as { baseServerVersion?: number; baseServerFingerprint?: string; project: SceneProjectDocument };
    expect(draft.baseServerVersion).toBe(4);
    expect(draft.baseServerFingerprint).toBe(serializeSceneProject(serverProject));
    expect(draft.project.scenes[0].name).toBe('Edição durante POST');
    expect(draft.project.scenes[0].objects).toHaveLength(1);
    expect(draft.project.scenes[0].camera.position).toEqual(cameraPosition);
    expect(screen.getByRole('button', { name: 'Desfazer' })).not.toBeDisabled();

    const secondSavedProject = onProjectChange.mock.calls[onProjectChange.mock.calls.length - 1][0] as SceneProjectDocument;
    view.rerender(<Vision3DEditor theme="dark" initialProject={secondSavedProject} onProjectChange={onProjectChange} storageContextKey={context} dashboardUid={uid} serverVersion={5} />);
    await waitFor(() => expect(screen.getByLabelText('Nome da cena')).toHaveValue('Edição durante POST'));
    const secondDraft = JSON.parse(localStorage.getItem(getProjectDraftKey(context, uid))!) as { baseServerVersion?: number; baseServerFingerprint?: string };
    expect(secondDraft.baseServerVersion).toBe(5);
    expect(secondDraft.baseServerFingerprint).toBe(serializeSceneProject(secondSavedProject));
    expect(screen.queryByText(/Conflito: a versão contextual/)).not.toBeInTheDocument();
  });

  it('persists deliberate camera changes only when settled and ignores numeric jitter', async () => {
    const project = createSceneProject(createEmptyScene());
    const onProjectChange = jest.fn();
    render(<Vision3DEditor theme="dark" initialProject={project} onProjectChange={onProjectChange} />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    await waitFor(() => expect(mockSceneEngineCallbacks?.onCamera).toBeDefined());
    onProjectChange.mockClear();
    const position = { x: 12, y: 8, z: 11 };
    const target = { x: 0, y: 0.7, z: 0 };

    act(() => mockSceneEngineCallbacks?.onCamera(position, target, 'perspective', 1, false));
    expect(onProjectChange).not.toHaveBeenCalled();
    act(() => mockSceneEngineCallbacks?.onCamera(position, target, 'perspective', 1, true));
    await waitFor(() => expect(onProjectChange).toHaveBeenCalledTimes(1));
    expect(onProjectChange.mock.calls[0][0].scenes[0].camera.position).toEqual(position);

    act(() => mockSceneEngineCallbacks?.onCamera({ x: position.x + 0.00001, y: position.y, z: position.z }, target, 'perspective', 1, true));
    expect(onProjectChange).toHaveBeenCalledTimes(1);
  });

  it('preserves a draft already stored under a Save As destination', async () => {
    const context = 'save-as-session';
    const serverProject = createSceneProject(createEmptyScene());
    const existingScene = createEmptyScene(); existingScene.name = 'Rascunho preexistente';
    const existingProject = createSceneProject(existingScene);
    const destinationKey = getProjectDraftKey(context, 'destination-dashboard');
    const existingEnvelope = serializeProjectDraftEnvelope(existingProject, 2, serializeSceneProject(serverProject));
    localStorage.setItem(destinationKey, existingEnvelope);
    const view = render(<Vision3DEditor theme="dark" initialProject={serverProject} storageContextKey={context} dashboardUid="new" serverVersion={3} projectLoadContextKey="save-as-session" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText('Nome da cena'), { target: { value: 'Projeto atual' } });
    await waitFor(() => expect(screen.getByLabelText('Nome da cena')).toHaveValue('Projeto atual'));
    const savedServerProject = { ...serverProject, projectId: 'saved-as-project-id' };
    view.rerender(<Vision3DEditor theme="dark" initialProject={savedServerProject} storageContextKey={context} dashboardUid="destination-dashboard" serverVersion={3} projectLoadContextKey="save-as-session" />);

    expect(localStorage.getItem(destinationKey)).toBe(existingEnvelope);
    expect(await screen.findByText(/Rascunho fora do contexto ativo/)).toBeInTheDocument();
    expect(screen.getByLabelText('Nome da cena')).toHaveValue('Projeto atual');
    expect(Object.keys(localStorage).some((key) => key.startsWith(`${destinationKey}:save-as-recovery:`))).toBe(true);
  });

  it('clears placement collision notices and previews when switching scenes', async () => {
    mockEngine.getPlacementOverlaps.mockReturnValue(['Célula industrial robotizada']);
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    const equipment = await screen.findByTitle(/Carcaça voluta/);
    const dataTransfer = { effectAllowed: '', types: [] as string[], data: new Map<string, string>(), setData(type: string, value: string) { this.types.push(type); this.data.set(type, value); }, getData(type: string) { return this.data.get(type) ?? ''; } };
    fireEvent.dragStart(equipment, { dataTransfer });
    fireEvent.dragOver(screen.getByRole('region', { name: 'Viewport 3D' }), { dataTransfer, clientX: 400, clientY: 300 });
    expect(await screen.findByText(/Sobreposição AABB: 1/)).toBeInTheDocument();

    fireEvent.click(screen.getByText('Arquivo'));
    fireEvent.click(screen.getByRole('button', { name: 'Nova cena vazia' }));

    expect(screen.queryByText(/Sobreposição AABB/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Inserção bloqueada por sobreposição.*Célula industrial robotizada/)).not.toBeInTheDocument();
    expect(mockEngine.cancelPlacement).toHaveBeenCalled();
  });

  it('edits custom subpart local transforms and material properties from the inspector', async () => {
    const scene = createEmptyScene();
    const object = createSceneObject('motor', 1);
    object.id = 'custom-test';
    object.name = 'Modelo de teste';
    object.customModel = { version: 1, name: object.name, nodes: [
      { id: 'frame', kind: 'group', name: 'Estrutura', parentId: 'root', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true },
      { id: 'panel', kind: 'mesh', name: 'Painel', parentId: 'frame', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, visible: true, geometry: { kind: 'box', width: 1, height: 2, depth: 0.5 }, material: { color: '#718797', metalness: 0.4, roughness: 0.6, opacity: 1 } },
    ] };
    scene.objects = [object];
    render(<Vision3DEditor theme="dark" initialProject={createSceneProject(scene)} />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Abas do painel esquerdo' })).getByRole('button', { name: 'Cena' }));
    fireEvent.click(screen.getAllByRole('button', { name: /Modelo de teste/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Expandir subpartes Estrutura' }));
    fireEvent.click(screen.getAllByRole('button', { name: /Painel/ })[0]);
    const inspector = await screen.findByRole('region', { name: 'Propriedades da subparte Painel' });
    const localX = within(inspector).getByRole('spinbutton', { name: 'Posição local X' });
    fireEvent.change(localX, { target: { value: '1.5' } });
    fireEvent.blur(localX);
    const width = within(inspector).getByRole('spinbutton', { name: 'Geometria width' });
    fireEvent.change(width, { target: { value: '3' } });
    fireEvent.blur(width);
    fireEvent.change(within(inspector).getByRole('spinbutton', { name: 'Material roughness' }), { target: { value: '0.25' } });
    expect(within(inspector).getByRole('spinbutton', { name: 'Posição local X' })).toHaveValue(1.5);
    expect(screen.getByRole('button', { name: 'Desfazer' })).not.toBeDisabled();
  });

  it('collapses the library and inspector in Code mode and restores them in the visual editor', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    const library = screen.getByLabelText('Biblioteca e hierarquia');
    const inspector = screen.getByLabelText('Propriedades e simulação');
    expect(library).toHaveStyle({ display: 'block' });
    expect(inspector).toHaveStyle({ display: 'block' });
    fireEvent.click(screen.getByRole('button', { name: 'Código' }));
    await screen.findByTestId('programming-3d-panel');
    expect(library).toHaveStyle({ display: 'none' });
    expect(inspector).toHaveStyle({ display: 'none' });
    expect(screen.getByRole('region', { name: 'Viewport 3D' })).toHaveStyle({ gridColumn: '3' });
    expect(screen.getByRole('separator', { name: 'Redimensionar painel esquerdo' })).toHaveStyle({ gridColumn: '2' });
    expect(screen.getByRole('separator', { name: 'Redimensionar inspetor' })).toHaveStyle({ gridColumn: '4' });
    fireEvent.click(screen.getByRole('button', { name: 'Editor visual' }));
    expect(library).toHaveStyle({ display: 'block' });
    expect(inspector).toHaveStyle({ display: 'block' });
  });

  it('does not present transform gizmo controls as active without a selection', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    const tools = within(screen.getByRole('toolbar', { name: 'Ferramentas do canvas 3D' }));
    fireEvent.click(tools.getByRole('button', { name: 'Mover' }));
    expect(tools.getByRole('button', { name: 'Mover' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(screen.getByTestId('vision3d-context-toolbar')).queryByLabelText('Incremento de posição')).not.toBeInTheDocument();
  });

  it('cancels an uncommitted preview without adding a scene object', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    const equipment = await screen.findByTitle(/Carcaça voluta/);
    const dataTransfer = { effectAllowed: '', types: [] as string[], setData(type: string) { this.types.push(type); } };
    fireEvent.dragStart(equipment, { dataTransfer });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(mockEngine.cancelPlacement).toHaveBeenCalledTimes(1);
    expect(mockEngine.add).not.toHaveBeenCalled();
    expect(screen.queryByText(/Prévia fantasma/)).not.toBeInTheDocument();
  });

  it('commits precise signed numeric transforms when a field is confirmed', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(await screen.findByTitle(/Carcaça voluta/));
    const positionFields = screen.getByText('Posição XYZ (m)').closest('fieldset');
    expect(positionFields).not.toBeNull();
    const xPosition = within(positionFields as HTMLFieldSetElement).getByRole('spinbutton', { name: 'X' });
    fireEvent.change(xPosition, { target: { value: '-0.25' } });
    expect(xPosition).toHaveValue(-0.25);
    fireEvent.blur(xPosition);
    expect(mockEngine.update).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Desfazer' })).not.toBeDisabled();
  });

  it('locks editing shortcuts in view mode while retaining saved camera views', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Visualização' }));
    expect(screen.queryByLabelText('Nome da cena')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Selecionar todos' })).not.toBeInTheDocument();
    mockEngine.setTransformMode.mockClear();
    fireEvent.keyDown(window, { key: 'e' });
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(mockEngine.setTransformMode).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Câmera'));
    fireEvent.change(screen.getByLabelText('Nome do ponto de vista'), { target: { value: 'Vista de teste' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar vista atual' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Editor visual' }));
    fireEvent.click(screen.getByText('Arquivo'));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar local' }));
    const saved = readSavedProject();
    expect(saved.scenes.find((scene) => scene.id === saved.activeSceneId)?.cameraViews?.[0].name).toBe('Vista de teste');
  });

  it('creates and persists a free pipe route from viewport clicks', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    mockEngine.getWorkPlanePoint.mockImplementationOnce(() => ({ x: 1, y: 0, z: 2 })).mockImplementationOnce(() => ({ x: 2, y: 0, z: 2 }));
    fireEvent.click(await screen.findByRole('button', { name: 'Iniciar trajeto' }));
    const viewport = screen.getByRole('region', { name: 'Viewport 3D' });
    fireEvent.click(viewport, { clientX: 100, clientY: 100 });
    fireEvent.click(viewport, { clientX: 220, clientY: 140 });
    expect(screen.getByText(/2 ponto\(s\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Finalizar livre' }));
    expect(mockEngine.setPipes).toHaveBeenCalled();
    fireEvent.click(screen.getByText('Arquivo'));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar local' }));
    const saved = readSavedProject();
    const activeScene = saved.scenes.find((scene) => scene.id === saved.activeSceneId)!;
    expect(activeScene.pipes).toHaveLength(1);
    expect(activeScene.pipes?.[0].points).toHaveLength(2);
  });

  it('creates an independent empty project scene and restores the prior scene when switching back', async () => {
    render(<Vision3DEditor theme="dark" />);
    await waitFor(() => expect(mockEngine.setSimulation).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Cena' }));
    fireEvent.click(screen.getByRole('button', { name: '＋ Vazia' }));
    expect(screen.getByLabelText('Nome da cena')).toHaveValue('Nova cena 3D');
    let project = readSavedProject();
    expect(project.scenes).toHaveLength(2);
    expect(project.scenes.find((scene) => scene.id === project.activeSceneId)?.objects).toHaveLength(0);
    const original = project.scenes.find((scene) => scene.id !== project.activeSceneId)!;
    const originalSceneButton = screen.getAllByRole('button', { name: new RegExp(original.name) }).find((button) => button.getAttribute('aria-current') !== 'page');
    expect(originalSceneButton).toBeDefined();
    fireEvent.click(originalSceneButton!);
    expect(screen.getByLabelText('Nome da cena')).toHaveValue(original.name);
    project = readSavedProject();
    expect(project.activeSceneId).toBe(original.id);
  });
});
