import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createEmptyScene, createSceneObject } from '../scene/SceneDocument';
import { createSceneProject, type SceneProjectDocument } from '../scene/SceneProject';
import { OperationalSceneViewer } from './OperationalSceneViewer';

let mockCallbacks: { onSelect: (id?: string) => void } | undefined;
const mockEngine = {
  setEditMode: jest.fn(), setOperationalSelectionEnabled: jest.fn(), setSimulation: jest.fn(), setScene: jest.fn(), setBehaviorOverrides: jest.fn(), setBehaviorTargetOverrides: jest.fn(),
  restoreCameraView: jest.fn(), frameScene: jest.fn(), dispose: jest.fn(),
};

jest.mock('../engine/SceneEngine', () => ({
  SceneEngine: {
    create: (_host: HTMLElement, _scene: unknown, callbacks: typeof mockCallbacks) => {
      mockCallbacks = callbacks;
      return mockEngine;
    },
  },
}));

describe('OperationalSceneViewer', () => {
  beforeEach(() => {
    mockCallbacks = undefined;
    Object.values(mockEngine).forEach((method) => method.mockReset());
  });

  it('renders the saved active scene read-only, navigates scenes and keeps JavaScript inert', async () => {
    const first = createEmptyScene();
    first.name = 'Cena A';
    const second = createEmptyScene();
    second.id = 'scene-operational-b';
    second.name = 'Cena B';
    const motor = createSceneObject('motor', 1);
    second.objects = [motor];
    second.programming = {
      version: 1, apiVersion: 1, mode: 'javascript', html: '', css: '',
      javascript: 'globalThis.__pimsSceneOpened = true;', declarative: '',
    };
    const project: SceneProjectDocument = { ...createSceneProject(first), activeSceneId: first.id, scenes: [first, second] };
    const view = render(<OperationalSceneViewer project={project} dashboardUid="dashboard-3d" />);

    await waitFor(() => expect(mockEngine.setEditMode).toHaveBeenCalledWith(false));
    expect(mockEngine.setOperationalSelectionEnabled).toHaveBeenCalledWith(true);
    expect(mockEngine.setSimulation).toHaveBeenCalled();
    expect((globalThis as typeof globalThis & { __pimsSceneOpened?: boolean }).__pimsSceneOpened).toBeUndefined();
    expect(screen.getByRole('link', { name: 'Abrir no Aperam Visualization' })).toHaveAttribute('href', '/a/pims-vision-app?dashboardUid=dashboard-3d&module=vision3d');

    fireEvent.change(screen.getByRole('combobox', { name: 'Cena do projeto' }), { target: { value: second.id } });
    await waitFor(() => expect(mockEngine.setScene).toHaveBeenCalledWith(second));
    act(() => mockCallbacks?.onSelect(motor.id));
    expect(screen.getByRole('status', { name: 'Informações do equipamento' })).toHaveTextContent('Motor elétrico 01');

    view.unmount();
    expect(mockEngine.dispose).toHaveBeenCalledTimes(1);
  });

  it('reports invalid projects instead of mounting an empty renderer', () => {
    render(<OperationalSceneViewer project={{} as SceneProjectDocument} dashboardUid="broken" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Projeto 3D inválido ou incompatível');
    expect(mockEngine.setEditMode).not.toHaveBeenCalled();
  });

  it('restores saved camera points of view without exposing editing controls', async () => {
    const scene = createEmptyScene();
    scene.cameraViews = [{ id: 'view-1', name: 'Forno', projection: 'perspective', position: { x: 4, y: 3, z: 5 }, target: { x: 0, y: 0, z: 0 } }];
    render(<OperationalSceneViewer project={createSceneProject(scene)} dashboardUid="dashboard-view" />);
    await waitFor(() => expect(mockEngine.setEditMode).toHaveBeenCalledWith(false));
    fireEvent.change(screen.getByRole('combobox', { name: 'Ponto de vista salvo' }), { target: { value: 'view-1' } });
    expect(mockEngine.restoreCameraView).toHaveBeenCalledWith(scene.cameraViews[0]);
    expect(screen.queryByText(/Biblioteca|Inspetor|Editar geometria/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Enquadrar' })).toBeInTheDocument();
  });

  it('shows instance-specific operational properties in the read-only equipment card', async () => {
    const scene = createEmptyScene();
    const motor = createSceneObject('motor', 1);
    motor.operationalProperties = [{ id: 'rpm', name: 'Velocidade', description: '', type: 'number', initialValue: 1450, unit: 'rpm', origin: 'simulation' }];
    scene.objects = [motor];
    render(<OperationalSceneViewer project={createSceneProject(scene)} dashboardUid="dashboard-operational" />);
    await waitFor(() => expect(mockEngine.setEditMode).toHaveBeenCalledWith(false));
    act(() => mockCallbacks?.onSelect(motor.id));
    expect(screen.getByRole('status', { name: 'Informações do equipamento' })).toHaveTextContent('Velocidade: 1450 rpm · Simulado');
  });
});
