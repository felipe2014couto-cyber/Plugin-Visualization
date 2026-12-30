# Documento de cena Vision 3D

## Versão 7 — propriedades operacionais por instância

Cada equipamento pode declarar até 32 itens em `operationalProperties`. O registro guarda `id`, `name`, `description`, `type`, `initialValue`, `origin` e, conforme o tipo, `unit`, limites numéricos e opções de enumeração. Tipos aceitos: `number`, `text`, `boolean`, `color`, `enum`, `vector` e `state`. IDs, valores, limites, opções e tamanhos são validados antes de salvar ou carregar. As propriedades ficam em cada objeto da cena; editar uma instância não modifica outra instância que compartilha o mesmo tipo/modelo.

`initialValue` é um valor inicial/fallback de configuração, não uma amostra viva. Qualidade e timestamp continuam pertencendo ao estado transitório de amostras (`DataSample`) e não são gravados como telemetria atual. Nesta entrega, o editor permite configurar origens `fixed` e `simulation`. Os valores de origem `pi`, `expression` e `runtime` existem no contrato versionado para evolução compatível, mas não podem ser selecionados no editor até que bindings direcionados, avaliador validado e runtime sejam implementados e testados. Não há escrita PI.

Documentos v1–v6 migram para v7 com `operationalProperties: []` nos objetos antigos, sem alterar transforms, bindings existentes, projetos, IDs ou conteúdo de dashboard.

O formato é JSON validado pelo `SceneSerializer`, com limite de 5 MB e 500 entidades combinadas (equipamentos e trajetos).

## Versão 3 (legada)

`schemaVersion: 3` adiciona:

- `groups`: lista de `{ id, name, parentId?, visible, locked }`. `parentId` cria subgrupos; referências cíclicas e pais inexistentes são rejeitados.
- `layers`: lista de `{ id, name, visible, locked }`. A lista deve ser válida e ter identificadores únicos.
- Equipamentos: `groupId?`, `layerId?` e `locked?` para hierarquia, camada e proteção contra edição acidental.

As posições, rotações e escalas dos equipamentos permanecem em coordenadas mundiais. Agrupar/desagrupar só altera referências; não converte transforms nem altera a posição espacial. Uma camada ausente durante migração usa `layer-equipment`.

## Migrações

Documentos v1 e v2 eram migrados para v3. A migração atual encadeia essas versões até v4, preservando IDs, transforms, bindings, materiais, conexões e dados de câmera existentes.

A malha fantasma e preferências locais da interface não são serializadas. Colagens em cenas com camadas diferentes mapeiam referências ausentes para a camada padrão do destino.

## Validação

O serializer rejeita tipos, IDs e referências inválidos, ciclos de grupos, limites excedidos e conexões/rotas que apontem para equipamentos/portas inexistentes. Estados de renderer, amostras em tempo real e objetos Three.js não fazem parte do documento.

## Versão atual: v4

v4 persiste `pipes[]`, `workPlane`, `environment`, `cameraViews[]`, zoom da câmera e pivô opcional dos grupos. v1, v2 e v3 migram para v4 com valores padrão; campos ausentes em v4 também são normalizados. Rotas têm limite de 200 por documento e 100 pontos cada (2.000 pontos no total), e equipamentos mais rotas respeitam o teto conjunto de 500. A validação rejeita IDs/portas referenciados inválidos, valores não finitos, zoom/diâmetros fora dos limites e documentos maiores que 5 MB. Consulte `PIPING.md` para semântica e limitações das referências.
