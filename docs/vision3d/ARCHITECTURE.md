# Arquitetura

`src/vision3d/` isola o motor gráfico, componentes React, geometria, documento, simulação e bindings. O `Vision3DEditor` é importado com `React.lazy` pela aplicação. Three.js e os controles Orbit/Transform entram somente no chunk da Visão 3D; painéis tradicionais não criam renderer WebGL.

## Fluxo

1. `SceneSerializer` valida importação/exportação contra schema versão 1, limite de 500 objetos e limite de 5 MB.
2. `SceneEngine` cria um renderer para o elemento host, câmera, luzes, helpers, controles e objetos.
3. `EquipmentFactory` monta geometrias independentes por equipamento.
4. `MockDataProvider` fornece amostras locais normalizadas; `BindingEngine` valida qualidade, estado, idade e conversão declarativa.
5. O loop usa delta de tempo, atualiza os objetos existentes e publica FPS/draw calls uma vez por segundo.

Não há `eval`, iframe ou carregamento de código customizado. Importação de cena trata texto como dados e rejeita propriedades fora do contrato.

## Persistência

Exportar/importar JSON funciona sem backend. **Salvar local** mantém a cena no `localStorage` do navegador, separada por perfil/navegador. Persistência no backend de displays, migração de formatos antigos e compartilhamento de cenas 3D ficam para fase posterior.

## Dados

O contrato `DataSample` já prevê id, valor tipado, unidade, timestamp, qualidade, estado e origem (`mock`/`grafana`). A fase 1 só produz origem `mock`; integração com DataFrames e PIMS ainda não está ligada.
