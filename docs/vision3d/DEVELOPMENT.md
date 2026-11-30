# Desenvolvimento

Pré-requisitos: Node.js 20 ou superior e npm conforme `packageManager` no `package.json`.

```bash
npm ci
npm run typecheck
npm run test:ci
npm run lint
npm run build
```

O `npm run dev` acompanha o plugin por webpack segundo a configuração atual do repositório. Para validar o WebGL integrado, carregue o build do plugin num Grafana compatível, abra **Visão 3D**, confira se o canvas desenha, teste seleção, órbita, zoom, transformações e alternância de câmera. Jest usa mocks para geometria, schema e bindings; Jest por si só não prova que WebGL desenha num navegador.

Ao adicionar um equipamento, atualize `EquipmentType`, `createSceneObject`, `EquipmentFactory` e os testes. Mantenha geometrias/materiais próprios por grupo e libere-os ao remover/desmontar. Grade, eixos e sombras podem ser ligados/desligados na barra de ferramentas; sombras iniciam desligadas para preservar desempenho.
