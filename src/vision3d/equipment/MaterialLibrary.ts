export interface EquipmentMaterialPreset {
  id: string;
  label: string;
  metalness: number;
  roughness: number;
}

export const EQUIPMENT_MATERIALS: EquipmentMaterialPreset[] = [
  { id: 'painted-steel', label: 'Aço pintado', metalness: 0.48, roughness: 0.42 },
  { id: 'carbon-steel', label: 'Aço carbono', metalness: 0.78, roughness: 0.36 },
  { id: 'stainless-steel', label: 'Aço inoxidável', metalness: 0.9, roughness: 0.22 },
  { id: 'brushed-aluminum', label: 'Alumínio escovado', metalness: 0.82, roughness: 0.3 },
  { id: 'copper', label: 'Cobre', metalness: 0.85, roughness: 0.28 },
  { id: 'polymer', label: 'Polímero', metalness: 0.08, roughness: 0.55 },
  { id: 'concrete', label: 'Concreto', metalness: 0, roughness: 0.92 },
];

export type EquipmentMaterialId = (typeof EQUIPMENT_MATERIALS)[number]['id'];

export function isEquipmentMaterialId(value: unknown): value is EquipmentMaterialId {
  return typeof value === 'string' && EQUIPMENT_MATERIALS.some((material) => material.id === value);
}
