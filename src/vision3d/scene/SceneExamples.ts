import { createEmptyScene, createSceneObject, type EquipmentType, type SceneDocument } from './SceneDocument';

export type SceneExampleId = 'steel' | 'hydraulic' | 'cooling' | 'handling';
export const SCENE_EXAMPLES: Array<{ id: SceneExampleId; label: string; description: string }> = [
  { id: 'steel', label: 'Linha de aço', description: 'Desbobinamento, laminação, forno e bobinamento demonstrativos.' },
  { id: 'hydraulic', label: 'Sistema hidráulico', description: 'Reservatório, bomba, tubulação, válvula e cilindro.' },
  { id: 'cooling', label: 'Sistema de refrigeração', description: 'Torre, bombas, trocador, tanques e tubulações.' },
  { id: 'handling', label: 'Movimentação industrial', description: 'Ponte rolante, talha, bobina e estrutura demonstrativas.' },
];

const arrange = (scene: SceneDocument, types: EquipmentType[], columns = 4): SceneDocument => {
  const spacing = 3.4;
  scene.objects = types.map((type, index) => {
    const object = createSceneObject(type, index + 1);
    object.id = `${scene.id}-${type}-${index + 1}`;
    object.position = { x: (index % columns - (columns - 1) / 2) * spacing, y: 0, z: (Math.floor(index / columns) - 0.5) * spacing };
    return object;
  });
  scene.camera.target = { x: 0, y: 0.7, z: 0 };
  return scene;
};

export function createSceneExample(id: SceneExampleId): SceneDocument {
  const scene = createEmptyScene();
  scene.id = `vision3d-demo-${id}`;
  scene.dataMode = 'simulation';
  scene.name = `Demonstração — ${SCENE_EXAMPLES.find((example) => example.id === id)?.label ?? id}`;
  const types: Record<SceneExampleId, EquipmentType[]> = {
    steel: ['uncoiler','coil','fourHighMill','roller','furnace','sheet','recoiler','coil'],
    hydraulic: ['rectangularReservoir','centrifugalPump','straightPipe','butterflyValve','hydraulicCylinder','motor','flange','tee'],
    cooling: ['coolingTower','industrialFan','verticalTank','centrifugalPump','straightPipe','heatExchanger','verticalPump','horizontalTank'],
    handling: ['bridgeCrane','hoist','coil','motor','roller','straightPipe'],
  };
  return arrange(scene, types[id]);
}
