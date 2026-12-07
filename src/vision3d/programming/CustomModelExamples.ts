export type CustomModelExampleId = 'robotArm' | 'forklift' | 'inspectionRobot' | 'rollingMill' | 'industrialPlant';

export const CUSTOM_MODEL_EXAMPLES: Record<CustomModelExampleId, string> = {
  robotArm: `model.scene("Braço robótico procedural");
const aço = model.material({ color: "#718797", metalness: 0.82, roughness: 0.28 });
const grafite = model.material({ color: "#293844", metalness: 0.45, roughness: 0.48 });
const sinal = model.material({ color: "#e6a63d", metalness: 0.35, roughness: 0.36 });
const base = model.group("Base", { position: { x: 0, y: 0.12, z: 0 } });
model.cylinder({ parent: base, name: "Base circular", radiusTop: 0.72, radiusBottom: 0.82, height: 0.24, material: grafite });
const giro = model.group("Corpo giratório", { parent: base, position: { x: 0, y: 0.18, z: 0 } });
model.box({ parent: giro, name: "Carcaça", width: 1.05, height: 0.76, depth: 0.72, material: aço });
const braço = model.group("Braço principal", { parent: giro, position: { x: 0.35, y: 0.36, z: 0 } });
model.cylinder({ parent: braço, name: "Junta do ombro", radiusTop: 0.28, radiusBottom: 0.28, height: 0.82, rotation: { x: 0, y: 0, z: 1.5708 }, material: sinal });
model.box({ parent: braço, name: "Segmento principal", position: { x: 1.15, y: 0.48, z: 0 }, width: 2.35, height: 0.3, depth: 0.34, material: aço });
const antebraço = model.group("Antebraço", { parent: braço, position: { x: 2.32, y: 0.48, z: 0 } });
model.cylinder({ parent: antebraço, name: "Junta do cotovelo", radiusTop: 0.24, radiusBottom: 0.24, height: 0.64, rotation: { x: 0, y: 0, z: 1.5708 }, material: sinal });
model.box({ parent: antebraço, name: "Segmento distal", position: { x: 0.84, y: 0.3, z: 0 }, width: 1.7, height: 0.24, depth: 0.28, material: aço });
const garra = model.group("Garra", { parent: antebraço, position: { x: 1.72, y: 0.3, z: 0 } });
model.box({ parent: garra, name: "Palma", width: 0.38, height: 0.24, depth: 0.42, material: grafite });
for (let dedo = 0; dedo < 2; dedo += 1) {
  model.box({ parent: garra, name: \`Dedo \${dedo + 1}\`, position: { x: 0.32, y: 0.12, z: dedo === 0 ? -0.18 : 0.18 }, width: 0.42, height: 0.1, depth: 0.1, material: sinal });
}
model.animate(giro, { property: "rotation", axis: "y", from: -0.45, to: 0.45, duration: 5000, repeat: "yoyo" });
model.animate(braço, { property: "rotation", axis: "z", from: -0.25, to: 0.3, duration: 3200, repeat: "yoyo" });
model.animate(antebraço, { property: "rotation", axis: "z", from: -0.5, to: 0.2, duration: 2400, repeat: "yoyo" });
console.log("Braço articulado gerado do zero.");`,
  forklift: `model.scene("Empilhadeira compacta");
const aço = model.material({ color: "#e1aa3c", metalness: 0.35, roughness: 0.4 });
const grafite = model.material({ color: "#26343e", metalness: 0.62, roughness: 0.48 });
const borracha = model.material({ color: "#14191d", metalness: 0.05, roughness: 0.94 });
const base = model.group("Chassi");
model.box({ parent: base, name: "Chassi principal", position: { x: 0, y: 0.55, z: 0 }, width: 2.5, height: 0.45, depth: 1.25, material: aço });
for (const x of [-0.78, 0.82]) for (const z of [-0.66, 0.66]) {
  const roda = model.group(\`Roda \${x} \${z}\`, { parent: base, position: { x, y: 0.38, z } });
  model.torus({ parent: roda, name: "Pneu", radius: 0.32, tube: 0.12, rotation: { x: 1.5708, y: 0, z: 0 }, material: borracha });
  model.cylinder({ parent: roda, name: "Cubo", radiusTop: 0.14, radiusBottom: 0.14, height: 0.18, rotation: { x: 1.5708, y: 0, z: 0 }, material: grafite });
}
model.box({ parent: base, name: "Contrapeso", position: { x: -1.08, y: 0.88, z: 0 }, width: 0.62, height: 0.68, depth: 1.05, material: grafite });
model.box({ parent: base, name: "Teto da cabine", position: { x: -0.15, y: 2.1, z: 0 }, width: 1.2, height: 0.13, depth: 1.1, material: aço });
for (const z of [-0.48, 0.48]) model.box({ parent: base, name: "Coluna da cabine", position: { x: -0.15, y: 1.56, z }, width: 0.09, height: 1.05, depth: 0.09, material: grafite });
const torre = model.group("Torre de elevação", { parent: base, position: { x: 1.08, y: 1.18, z: 0 } });
for (const z of [-0.42, 0.42]) model.box({ parent: torre, name: "Longarina", position: { x: 0, y: 0.62, z }, width: 0.13, height: 1.45, depth: 0.13, material: grafite });
const garfos = model.group("Garfos móveis", { parent: torre, position: { x: 0.3, y: 0.35, z: 0 } });
model.box({ parent: garfos, name: "Espinha dos garfos", width: 0.2, height: 0.22, depth: 0.95, material: aço });
for (const z of [-0.32, 0.32]) model.box({ parent: garfos, name: "Garfo", position: { x: 0.7, y: -0.08, z }, width: 1.45, height: 0.1, depth: 0.12, material: aço });
model.animate(garfos, { property: "position", axis: "y", from: 0.25, to: 0.95, duration: 4000, repeat: "yoyo" });`,
  inspectionRobot: `model.scene("Robô móvel de inspeção");
const corpo = model.material({ color: "#548399", metalness: 0.58, roughness: 0.37 });
const escuro = model.material({ color: "#1b2830", metalness: 0.3, roughness: 0.7 });
const sensor = model.material({ color: "#55d6c2", metalness: 0.25, roughness: 0.24, emissive: "#166e63", emissiveIntensity: 1.8 });
const robô = model.group("Plataforma móvel");
model.box({ parent: robô, name: "Chassi", position: { x: 0, y: 0.45, z: 0 }, width: 1.55, height: 0.52, depth: 1.15, material: corpo });
for (const x of [-0.48, 0.48]) for (const z of [-0.62, 0.62]) {
  const roda = model.group(\`Roda \${x} \${z}\`, { parent: robô, position: { x, y: 0.3, z } });
  model.cylinder({ parent: roda, name: "Roda omnidirecional", radiusTop: 0.28, radiusBottom: 0.28, height: 0.16, rotation: { x: 1.5708, y: 0, z: 0 }, material: escuro });
  model.animate(roda, { property: "rotation", axis: "z", from: 0, to: 6.283, duration: 1500, repeat: "loop" });
}
model.box({ parent: robô, name: "Tampa superior", position: { x: 0, y: 0.8, z: 0 }, width: 1.18, height: 0.2, depth: 0.92, material: escuro });
model.sphere({ parent: robô, name: "Sensor lidar", position: { x: 0.1, y: 0.98, z: 0 }, radius: 0.17, material: sensor });
model.cylinder({ parent: robô, name: "Antena", position: { x: -0.48, y: 1.12, z: 0.32 }, radiusTop: 0.025, radiusBottom: 0.025, height: 0.65, material: escuro });
model.sphere({ parent: robô, name: "Sensor frontal", position: { x: 0.79, y: 0.48, z: 0 }, radius: 0.12, material: sensor });
model.animate(robô, { property: "position", axis: "x", from: -1.8, to: 1.8, duration: 8000, repeat: "yoyo" });`,
  rollingMill: `model.scene("Laminador industrial procedural");
const estrutura = model.material({ color: "#526a78", metalness: 0.76, roughness: 0.34 });
const rolo = model.material({ color: "#abb9c1", metalness: 0.9, roughness: 0.2 });
const motor = model.material({ color: "#bc6240", metalness: 0.48, roughness: 0.42 });
const planta = model.group("Laminador");
for (const z of [-1.25, 1.25]) {
  model.box({ parent: planta, name: "Coluna da gaiola", position: { x: 0, y: 1.55, z }, width: 0.38, height: 3.1, depth: 0.42, material: estrutura });
  for (const y of [0.78, 1.72, 2.66]) {
    const grupoRolo = model.group(\`Conjunto de rolos \${z} \${y}\`, { parent: planta, position: { x: 0, y, z } });
    model.cylinder({ parent: grupoRolo, name: "Cilindro laminador", radiusTop: 0.4, radiusBottom: 0.4, height: 2.2, rotation: { x: 1.5708, y: 0, z: 0 }, material: rolo });
    model.animate(grupoRolo, { property: "rotation", axis: "z", from: 0, to: 0.12, duration: 1800, repeat: "yoyo" });
  }
}
for (const x of [-1.35, 1.35]) model.box({ parent: planta, name: "Travessa superior", position: { x, y: 2.9, z: 0 }, width: 0.45, height: 0.4, depth: 3.05, material: estrutura });
for (const x of [-1.2, 1.2]) {
  const acionamento = model.group(\`Acionamento \${x}\`, { parent: planta, position: { x, y: 0.55, z: 1.65 } });
  model.cylinder({ parent: acionamento, name: "Motor de rolos", radiusTop: 0.33, radiusBottom: 0.33, height: 0.72, rotation: { x: 1.5708, y: 0, z: 0 }, material: motor });
}
const chapa = model.group("Chapa em movimento", { parent: planta, position: { x: -3, y: 1.65, z: 0 } });
model.box({ parent: chapa, name: "Chapa de aço", width: 1.4, height: 0.08, depth: 1.35, material: rolo });
model.animate(chapa, { property: "position", axis: "x", from: -3, to: 3, duration: 7000, repeat: "loop" });`,
  industrialPlant: `model.scene("Planta industrial completa");
const concreto = model.material({ color: "#56636b", metalness: 0.16, roughness: 0.86 });
const aço = model.material({ color: "#718897", metalness: 0.78, roughness: 0.32 });
const tanque = model.material({ color: "#42889c", metalness: 0.54, roughness: 0.3 });
const luz = model.material({ color: "#e9aa3f", metalness: 0.32, roughness: 0.42 });
const fábrica = model.group("Planta siderúrgica");
model.box({ parent: fábrica, name: "Piso industrial", position: { x: 0, y: -0.18, z: 0 }, width: 22, height: 0.3, depth: 14, material: concreto });
const prédio = model.group("Galpão de processo", { parent: fábrica, position: { x: 0, y: 0, z: -4.8 } });
for (const x of [-7, 0, 7]) {
  model.box({ parent: prédio, name: "Parede lateral", position: { x, y: 2.6, z: 0 }, width: 0.25, height: 5.2, depth: 5.4, material: aço });
  model.box({ parent: prédio, name: "Coluna estrutural", position: { x, y: 3.1, z: 0 }, width: 0.32, height: 6.2, depth: 0.35, material: luz });
}
model.box({ parent: prédio, name: "Cobertura", position: { x: 0, y: 5.25, z: 0 }, width: 14.2, height: 0.24, depth: 5.6, material: aço });
const tanques = model.group("Área de tanques", { parent: fábrica, position: { x: -5, y: 0, z: 2.4 } });
for (let i = 0; i < 3; i += 1) {
  const unidade = model.group(\`Tanque \${i + 1}\`, { parent: tanques, position: { x: i * 3.6, y: 0, z: 0 } });
  model.cylinder({ parent: unidade, name: "Corpo do tanque", position: { x: 0, y: 1.5, z: 0 }, radiusTop: 0.9, radiusBottom: 0.9, height: 3, material: tanque });
  model.cone({ parent: unidade, name: "Teto cônico", position: { x: 0, y: 3.25, z: 0 }, radius: 0.9, height: 0.55, material: aço });
}
const tubulação = model.group("Tubulações", { parent: fábrica });
model.tube({ parent: tubulação, name: "Linha de processo", points: [{ x: -5, y: 2, z: 2.5 }, { x: -1, y: 2, z: 2.5 }, { x: -1, y: 4, z: 2.5 }, { x: 5, y: 4, z: 2.5 }], radius: 0.12, radialSegments: 12, material: aço });
const passarela = model.group("Plataforma elevada", { parent: fábrica, position: { x: 4.5, y: 2.8, z: 1.2 } });
model.box({ parent: passarela, name: "Piso da passarela", width: 4.2, height: 0.18, depth: 2.6, material: aço });
for (let i = 0; i < 5; i += 1) model.box({ parent: passarela, name: "Degrau", position: { x: -1.6 + i * 0.4, y: -0.35 - i * 0.28, z: 1.7 }, width: 0.42, height: 0.08, depth: 0.65, material: luz });
const chapa = model.group("Chapa transportada", { parent: fábrica, position: { x: -8, y: 0.35, z: 0.5 } });
model.box({ parent: chapa, name: "Chapa", width: 2.4, height: 0.09, depth: 1.3, material: luz });
model.animate(chapa, { property: "position", axis: "x", from: -8, to: 8, duration: 12000, repeat: "loop" });`,
};
