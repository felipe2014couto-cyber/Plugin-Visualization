import type { DisplayElement } from './displayElement';
import type { DisplaySurface } from './displaySurface';
import { generateId } from './ids';

export const EXTERNAL_PANEL_TYPE = 'external-panel';

export const externalPanelDestinations = [
  { id: 'steel-level-live', label: 'Nível do aço ao vivo', url: 'http://10.247.141.99:9401/painel/ao-vivo' },
] as const;

export function findExternalPanelDestination(id: unknown) {
  return externalPanelDestinations.find((destination) => destination.id === id);
}

type ExternalPanelDestinationId = typeof externalPanelDestinations[number]['id'];

export type ExternalPanelElement = DisplayElement<typeof EXTERNAL_PANEL_TYPE, { destinationId: ExternalPanelDestinationId }>;

export function createExternalPanel(
  destinationId: ExternalPanelDestinationId,
  surface: DisplaySurface,
  existingIds: readonly string[],
): ExternalPanelElement {
  const width = Math.min(800, surface.width);
  const height = Math.min(450, surface.height);
  let id = generateId();
  while (existingIds.includes(id)) {
    id = generateId();
  }
  return {
    id,
    type: EXTERNAL_PANEL_TYPE,
    x: (surface.width - width) / 2,
    y: (surface.height - height) / 2,
    width,
    height,
    properties: { destinationId },
  };
}
