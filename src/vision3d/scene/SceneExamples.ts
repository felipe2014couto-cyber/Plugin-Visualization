import { createEmptyScene, createSceneObject, type EquipmentType, type SceneDocument, type SceneObjectDocument, type ScenePipeRoute } from './SceneDocument';
import { EQUIPMENT_REGISTRY } from '../equipment/EquipmentRegistry';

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
  const arranged = arrange(scene, types[id]);
  const endpoint = (object: SceneObjectDocument, portId: string) => {
    const port = EQUIPMENT_REGISTRY.get(object.type)?.ports?.find((item) => item.id === portId);
    return port ? { objectId: object.id, portId, point: { x: object.position.x + port.position[0], y: object.position.y + port.position[1], z: object.position.z + port.position[2] } } : undefined;
  };
  const route = (fromObject: SceneObjectDocument | undefined, fromPort: string, toObject: SceneObjectDocument | undefined, toPort: string, suffix: string): ScenePipeRoute | undefined => {
    if (!fromObject || !toObject) {return undefined;}
    const from = endpoint(fromObject, fromPort); const to = endpoint(toObject, toPort);
    if (!from || !to) {return undefined;}
    return { id: `${scene.id}-pipe-${suffix}`, name: `Circuito demonstrativo ${suffix}`, from: { objectId: from.objectId, portId: from.portId }, to: { objectId: to.objectId, portId: to.portId }, points: [from.point, to.point], diameter: 0.28, color: id === 'cooling' ? '#56b9d4' : '#e09b46', opacity: 0.9, material: 'steel', routing: 'manual', fluidType: id === 'cooling' ? 'água simulada' : 'fluido demonstrativo', flowDirection: 1, flowSpeed: 0.8, flowVisible: false };
  };
  if (id === 'hydraulic') {
    const [reservoir, pump, valve, pipe] = [arranged.objects.find((item) => item.type === 'rectangularReservoir'), arranged.objects.find((item) => item.type === 'centrifugalPump'), arranged.objects.find((item) => item.type === 'butterflyValve'), arranged.objects.find((item) => item.type === 'straightPipe')];
    arranged.pipes = [route(reservoir, 'outlet', pump, 'inlet', 'sucção'), route(pump, 'outlet', valve, 'inlet', 'descarga'), route(valve, 'outlet', pipe, 'inlet', 'atuador')].filter((item): item is ScenePipeRoute => Boolean(item));
  } else if (id === 'cooling') {
    const [reservoir, pump, exchanger, tank] = [arranged.objects.find((item) => item.type === 'verticalTank'), arranged.objects.find((item) => item.type === 'centrifugalPump'), arranged.objects.find((item) => item.type === 'heatExchanger'), arranged.objects.find((item) => item.type === 'horizontalTank')];
    arranged.pipes = [route(reservoir, 'outlet', pump, 'inlet', 'retorno frio'), route(pump, 'outlet', exchanger, 'inlet', 'alimentação'), route(exchanger, 'outlet', tank, 'inlet', 'retorno')].filter((item): item is ScenePipeRoute => Boolean(item));
  }
  return arranged;
}
