# Documento de cena Vision 3D

O formato é JSON validado pelo `SceneSerializer`, com limite de 5 MB e 500 equipamentos.

## Versão 3

`schemaVersion: 3` adiciona:

- `groups`: lista de `{ id, name, parentId?, visible, locked }`. `parentId` cria subgrupos; referências cíclicas e pais inexistentes são rejeitados.
- `layers`: lista de `{ id, name, visible, locked }`. A lista deve ser válida e ter identificadores únicos.
- Equipamentos: `groupId?`, `layerId?` e `locked?` para hierarquia, camada e proteção contra edição acidental.

As posições, rotações e escalas dos equipamentos permanecem em coordenadas mundiais. Agrupar/desagrupar só altera referências; não converte transforms nem altera a posição espacial. Uma camada ausente durante migração usa `layer-equipment`.

## Migrações

Documentos v1 e v2 são migrados para v3. Migração preserva IDs, transformações, propriedades, bindings, materiais, conexões e dados de câmera existentes. Novas cenas antigas recebem `groups: []`, camada padrão e `layerId` padrão em cada equipamento. A exportação sempre grava a versão atual.

A Fase 4B não altera o schema: clipboard, quantidade/eixo de cópias, grade e modo local/global são estado temporário da interface. A malha fantasma nunca é serializada. Uma inserção só vira equipamento v3 após confirmação. Colagens em cenas com camadas diferentes mapeiam uma camada ausente para a camada padrão do destino.

## Validação

O serializer rejeita tipos, IDs e referências inválidos, ciclos de grupos, objetos acima do limite e conexões que apontem para equipamentos/portas inexistentes. Estados de renderer, amostras em tempo real e objetos Three.js não fazem parte do documento.
