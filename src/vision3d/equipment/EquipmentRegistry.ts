import type { EquipmentType, SceneBindingProperty } from '../scene/SceneDocument';

export type EquipmentCategory = 'mechanical' | 'hydraulic' | 'piping' | 'storage' | 'thermal' | 'transport' | 'steelmaking' | 'instrumentation' | 'infrastructure';
export interface EquipmentPort { id: string; label: string; position: [number, number, number]; direction: [number, number, number]; kind: 'fluid' | 'shaft' | 'material' | 'load'; diameter?: number }
export interface EquipmentAnimationSubpart { id: string; label: string; objectName: string; axis: 'x' | 'y' | 'z'; capability: 'rotation' | 'translation' | 'scale' }
export interface EquipmentDefinition {
  type: EquipmentType; label: string; category: EquipmentCategory; description: string; color: string;
  geometry: 'motor' | 'coil' | 'roller' | 'conveyor' | 'furnace' | 'sheet' | 'pump' | 'valve' | 'pipe' | 'tank' | 'fan' | 'heat-exchanger' | 'cylinder' | 'crane' | 'signal-tower';
  properties: Array<{ id: string; label: string; min: number; max: number; defaultValue: number; unit?: string }>;
  bindings: SceneBindingProperty[]; ports?: EquipmentPort[]; animations: string[];
}

const common = ['alarm', 'operatingState', 'label', 'position.x', 'position.y', 'position.z', 'rotation.x', 'rotation.y', 'rotation.z', 'scale.x', 'scale.y', 'scale.z', 'visible', 'color', 'opacity', 'material.emissiveIntensity'] as SceneBindingProperty[];
const fluidPorts = (diameter = 0.35): EquipmentPort[] => [
  { id: 'inlet', label: 'Entrada', position: [-1, 0.4, 0], direction: [-1, 0, 0], kind: 'fluid', diameter },
  { id: 'outlet', label: 'Saída', position: [1, 0.4, 0], direction: [1, 0, 0], kind: 'fluid', diameter },
];
const make = (type: EquipmentType, label: string, category: EquipmentCategory, geometry: EquipmentDefinition['geometry'], color: string, description: string, properties: Array<{ id: string; label: string; min: number; max: number; unit?: string }> = [], bindings: SceneBindingProperty[] = [], animations: string[] = [], ports?: EquipmentPort[]): EquipmentDefinition => ({
  type,
  label,
  category,
  geometry,
  color,
  description,
  properties: properties.map((property) => ({
    ...property,
    defaultValue: Math.max(property.min, Math.min(property.max, property.id === 'capacity' ? 100 : property.id === 'span' ? 7 : property.id === 'length' ? 4 : property.id === 'height' ? 3 : property.id === 'width' ? 2 : 1)),
  })),
  bindings: [...common, ...bindings],
  animations,
  ports,
});

export const EQUIPMENT_DEFINITIONS: EquipmentDefinition[] = [
  make('motor','Motor elétrico','mechanical','motor','#416b8a','Motor industrial com carcaça aletada e eixo.',[],['rotationSpeed','temperature','current','vibration'],['rotation','temperature','vibration']),
  make('coil','Bobina de aço','steelmaking','coil','#9ca8b4','Bobina metálica com núcleo, espiras e flanges.',[{id:'diameter',label:'Diâmetro',min:0.2,max:8,unit:'m'},{id:'width',label:'Largura',min:0.1,max:4,unit:'m'}],['rotationSpeed'],['rotation']),
  make('roller','Rolo industrial','mechanical','roller','#aab4bd','Rolo com eixo e mancais.',[],['rotationSpeed','lineSpeed'],['rotation']),
  make('conveyor','Mesa transportadora','transport','conveyor','#40505f','Transportador de rolos com estrutura e guias.',[{id:'length',label:'Comprimento',min:0.5,max:30,unit:'m'},{id:'width',label:'Largura',min:0.2,max:8,unit:'m'}],['lineSpeed','flowDirection'],['flow']),
  make('furnace','Forno industrial','thermal','furnace','#bb6544','Câmara térmica com abertura emissiva.',[],['temperature','materialTemperature'],['temperature']),
  make('sheet','Chapa de aço','steelmaking','sheet','#d0d8df','Chapa plana com reflexos metálicos.',[{id:'length',label:'Comprimento',min:0.1,max:30,unit:'m'},{id:'width',label:'Largura',min:0.1,max:8,unit:'m'}],['lineSpeed','materialTemperature'],['linear']),
  make('centrifugalPump','Bomba centrífuga','hydraulic','pump','#2585a0','Carcaça voluta, base, motor e conexões de sucção e descarga.',[],['rotationSpeed','flowRate','pressure'],['rotation','flow'],fluidPorts()),
  make('verticalPump','Bomba vertical','hydraulic','pump','#21829a','Bomba vertical com coluna, motor e base.',[],['rotationSpeed','flowRate','pressure'],['rotation','flow'],fluidPorts()),
  make('butterflyValve','Válvula borboleta','hydraulic','valve','#df9d43','Corpo flangeado e disco de abertura rotativo.',[],['valveOpening'],['valve'],fluidPorts()),
  make('gateValve','Válvula gaveta','hydraulic','valve','#ce8744','Corpo com haste e volante de acionamento visual.',[],['valveOpening'],['valve'],fluidPorts()),
  make('ballValve','Válvula esfera','hydraulic','valve','#c9813e','Corpo de válvula com esfera indicadora de abertura.',[],['valveOpening'],['valve'],fluidPorts()),
  make('straightPipe','Tubo reto','piping','pipe','#9aa9b2','Trecho tubular com extremidades de conexão.',[{id:'length',label:'Comprimento',min:0.1,max:50,unit:'m'},{id:'diameter',label:'Diâmetro',min:0.05,max:4,unit:'m'}],['flowRate','flowDirection','flowSpeed','flowVisible'],['flow'],fluidPorts(0.28)),
  make('elbow90','Curva de 90°','piping','pipe','#93a4af','Curva tubular em quarto de volta.',[{id:'diameter',label:'Diâmetro',min:0.05,max:4,unit:'m'}],['flowRate','flowDirection','flowSpeed','flowVisible'],['flow'],fluidPorts(0.28)),
  make('tee','Conexão T','piping','pipe','#93a4af','Derivação tubular em T com três portas.',[],['flowRate','flowDirection','flowVisible'],['flow'],[{...fluidPorts()[0]}, {...fluidPorts()[1]}, {id:'branch',label:'Ramal',position:[0,1,0],direction:[0,1,0],kind:'fluid',diameter:0.3}]),
  make('flange','Flange','piping','pipe','#bbc5ca','Flange circular com parafusos simplificados.',[],[],[],fluidPorts(0.3)),
  make('verticalTank','Tanque vertical','storage','tank','#57869b','Tanque cilíndrico vertical com pés, teto e visor de nível.',[{id:'height',label:'Altura',min:0.2,max:30,unit:'m'},{id:'diameter',label:'Diâmetro',min:0.2,max:20,unit:'m'},{id:'capacity',label:'Capacidade',min:0,max:1e9,unit:'m³'}],['liquidLevel','temperature'],['level','temperature'],fluidPorts()),
  make('horizontalTank','Tanque horizontal','storage','tank','#64899a','Tanque horizontal em berços; nível representa altura geométrica, não volume.',[{id:'length',label:'Comprimento',min:0.2,max:30,unit:'m'},{id:'diameter',label:'Diâmetro',min:0.2,max:15,unit:'m'},{id:'levelModel',label:'Modelo de nível',min:0,max:1}],['liquidLevel'],['level'],fluidPorts()),
  make('rectangularReservoir','Reservatório retangular','storage','tank','#548a9a','Reservatório retangular com líquido translúcido.',[{id:'length',label:'Comprimento',min:0.2,max:30,unit:'m'},{id:'width',label:'Largura',min:0.2,max:20,unit:'m'},{id:'height',label:'Altura',min:0.2,max:20,unit:'m'}],['liquidLevel','temperature'],['level'],fluidPorts()),
  make('silo','Silo','storage','tank','#87969d','Silo vertical com corpo cilíndrico e cone de descarga.',[{id:'height',label:'Altura',min:0.2,max:40,unit:'m'},{id:'diameter',label:'Diâmetro',min:0.2,max:25,unit:'m'}],['materialLevel','flowRate'],['level','flow'],[{id:'outlet',label:'Descarga',position:[0,-2,0],direction:[0,-1,0],kind:'material',diameter:0.4}]),
  make('industrialFan','Ventilador industrial','mechanical','fan','#487c99','Carcaça circular, pás e grade frontal.',[],['fanSpeed','rotationSpeed'],['rotation']),
  make('coolingTower','Torre de resfriamento','thermal','fan','#648d87','Estrutura de torre, bacia, ventilador e painéis.',[],['fanSpeed','flowRate','temperature'],['rotation','flow']),
  make('heatExchanger','Trocador de calor','thermal','heat-exchanger','#a07a55','Casco, tampas e tubos de conexão.',[],['temperature','flowRate'],['temperature'],fluidPorts()),
  make('hydraulicCylinder','Cilindro hidráulico','hydraulic','cylinder','#82939d','Cilindro com corpo, haste móvel e olhais.',[{id:'stroke',label:'Curso',min:0.05,max:15,unit:'m'}],['pistonExtension','pressure'],['linear']),
  make('beltConveyor','Esteira transportadora','transport','conveyor','#3f525c','Transportador de correia com tambor de acionamento, roletes de retorno, estrutura e guias laterais.',[{id:'length',label:'Comprimento',min:0.5,max:30,unit:'m'},{id:'width',label:'Largura',min:0.2,max:8,unit:'m'}],['lineSpeed','flowDirection'],['flow'],[{id:'inlet',label:'Entrada',position:[-3.6,0.55,0],direction:[-1,0,0],kind:'material'},{id:'outlet',label:'Saída',position:[3.6,0.55,0],direction:[1,0,0],kind:'material'}]),
  make('bridgeCrane','Ponte rolante','transport','crane','#d5a147','Viga de ponte com carro, cabos e gancho.',[{id:'span',label:'Vão',min:1,max:50,unit:'m'},{id:'travel',label:'Posição longitudinal',min:-25,max:25,unit:'m'},{id:'trolley',label:'Posição transversal',min:-10,max:10,unit:'m'}],['bridgePosition','trolleyPosition','hookHeight','loadWeight'],['linear']),
  make('hoist','Talha','transport','crane','#cc9a48','Carro de talha, cabo e gancho de elevação.',[{id:'hookHeight',label:'Altura do gancho',min:0,max:20,unit:'m'}],['hookHeight','loadWeight'],['linear']),
  make('fourHighMill','Laminador de quatro cilindros','steelmaking','roller','#6d8493','Quatro cilindros de trabalho e apoio em quadro estrutural.',[],['rotationSpeed','lineSpeed'],['rotation']),
  make('uncoiler','Desbobinador','steelmaking','coil','#718392','Mandril expansível, suportes e bobina de entrada.',[{id:'diameter',label:'Diâmetro',min:0.2,max:8,unit:'m'}],['rotationSpeed','lineSpeed'],['rotation']),
  make('recoiler','Bobinador','steelmaking','coil','#748897','Mandril e bobina de saída com diâmetro ilustrativo.',[{id:'diameter',label:'Diâmetro',min:0.2,max:8,unit:'m'}],['rotationSpeed','lineSpeed'],['rotation']),
  make('signalTower','Torre de sinalização','instrumentation','signal-tower','#34434d','Coluna com três lentes de sinalização independentes.',[],['signalState'],['alarm']),
];

export const EQUIPMENT_REGISTRY = new Map(EQUIPMENT_DEFINITIONS.map((definition) => [definition.type, definition]));
/** Stable semantic targets exposed only where the native model already has separate geometry. */
export const EQUIPMENT_ANIMATION_SUBPARTS: Partial<Record<EquipmentType, EquipmentAnimationSubpart[]>> = {
  motor: [{ id: 'shaft', label: 'Eixo', objectName: 'shaft', axis: 'x', capability: 'rotation' }],
  coil: [{ id: 'winding', label: 'Espiras', objectName: 'coil-winding', axis: 'y', capability: 'rotation' }],
  roller: [{ id: 'drum', label: 'Rolo', objectName: 'roller-drum', axis: 'z', capability: 'rotation' }],
  conveyor: Array.from({ length: 13 }, (_, index) => {
    const id = String(index + 1).padStart(2, '0');
    return { id: `roller-${id}`, label: `Rolete ${Number(id)}`, objectName: `conveyor-roller-${id}`, axis: 'z' as const, capability: 'rotation' as const };
  }),
  butterflyValve: [{ id: 'disc', label: 'Disco', objectName: 'valve-disc', axis: 'y', capability: 'rotation' }],
  hydraulicCylinder: [{ id: 'rod', label: 'Haste', objectName: 'piston-rod', axis: 'x', capability: 'translation' }],
  industrialFan: [{ id: 'blades', label: 'Hélice', objectName: 'fan-blades', axis: 'z', capability: 'rotation' }],
  coolingTower: [{ id: 'fan', label: 'Ventilador', objectName: 'fan-blades', axis: 'y', capability: 'rotation' }],
  centrifugalPump: [{ id: 'shaft', label: 'Eixo', objectName: 'pump-shaft', axis: 'x', capability: 'rotation' }],
  verticalPump: [{ id: 'shaft', label: 'Eixo', objectName: 'pump-shaft', axis: 'y', capability: 'rotation' }],
  bridgeCrane: [{ id: 'trolley', label: 'Carro', objectName: 'crane-trolley', axis: 'x', capability: 'translation' }, { id: 'cables', label: 'Cabos e gancho', objectName: 'crane-cables', axis: 'y', capability: 'translation' }],
  hoist: [{ id: 'trolley', label: 'Carro', objectName: 'crane-trolley', axis: 'x', capability: 'translation' }, { id: 'cables', label: 'Cabos e gancho', objectName: 'crane-cables', axis: 'y', capability: 'translation' }],
};
export const EQUIPMENT_CATEGORIES: Array<{ id: EquipmentCategory; label: string }> = [
  {id:'mechanical',label:'Mecânica'}, {id:'hydraulic',label:'Hidráulica'}, {id:'piping',label:'Tubulações'}, {id:'storage',label:'Armazenamento'}, {id:'thermal',label:'Térmica'}, {id:'transport',label:'Transporte'}, {id:'steelmaking',label:'Siderurgia'}, {id:'instrumentation',label:'Instrumentação'}, {id:'infrastructure',label:'Infraestrutura'},
];
export const COMMON_BINDING_PROPERTIES = common;

export function filterEquipmentDefinitions(term: string, category: EquipmentCategory | 'all' = 'all', favorites?: readonly EquipmentType[]): EquipmentDefinition[] {
  const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();
  const query = normalize(term);
  return EQUIPMENT_DEFINITIONS.filter((definition) =>
    (category === 'all' || definition.category === category)
    && (!favorites || favorites.includes(definition.type))
    && (!query || normalize(`${definition.label} ${definition.description}`).includes(query)));
}
