import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createEmptyScene, type SceneObjectDocument } from '../scene/SceneDocument';
import { serializeScene } from '../scene/SceneSerializer';

let mockPlacement: SceneObjectDocument | undefined;
const originalRequestAnimationFrame = window.requestAnimationFrame;
const originalCancelAnimationFrame = window.cancelAnimationFrame;

jest.mock('../engine/SceneEngine', () => {
  const mockEngine = {
    setQualityProfile: jest.fn(), setTransformMode: jest.fn(), setTransformSpace: jest.fn(), setSnapping: jest.fn(),
    setAreaSelectionEnabled: jest.fn(), setEditMode: jest.fn(), setSimulation: jest.fn(), setScene: jest.fn(),
    setSceneStructure: jest.fn(), add: jest.fn(), select: jest.fn(), selectMany: jest.fn(), update: jest.fn(),
    remove: jest.fn(), dispose: jest.fn(), centerCamera: jest.fn(), resetCamera: jest.fn(), frameSelection: jest.fn(),
    setShadows: jest.fn(), setHelpers: jest.fn(), getDiagnostics: jest.fn(() => ({ fps: 0, frameTimeMs: 0, objectCount: 0, drawCalls: 0, triangles: 0, geometries: 0, materials: 0 })),
    startPlacement: jest.fn(), updatePlacementAt: jest.fn(), confirmPlacement: jest.fn(), cancelPlacement: jest.fn(),
    getWorldBounds: jest.fn(() => []), getOverlayPosition: jest.fn(), getPortOverlayPosition: jest.fn(),
  };
  return { SceneEngine: { create: () => mockEngine }, __mockEngine: mockEngine };
});
jest.mock('../../pi/PiPointSearch', () => ({ PiPointSearch: () => null }));

import { Vision3DEditor } from '../components/Vision3DEditor';
const { __mockEngine: mockEngine } = jest.requireMock('../engine/SceneEngine') as { __mockEngine: Record<string, jest.Mock> };

describe('Vision3DEditor construction interactions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.requestAnimationFrame = jest.fn(() => 1) as unknown as typeof window.requestAnimationFrame;
    window.cancelAnimationFrame = jest.fn() as unknown as typeof window.cancelAnimationFrame;
    mockPlacement = undefined;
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
    const equipment = await screen.findByTitle(/Carcaça voluta/);
    fireEvent.click(equipment);
    expect(mockEngine.add).toHaveBeenCalledTimes(1);
  });

  it('cancels an uncommitted preview without adding a scene object', async () => {
    render(<Vision3DEditor theme="dark" />);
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
});
