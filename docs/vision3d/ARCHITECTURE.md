# Arquitetura

`src/vision3d/` isola o motor gráfico, componentes React, geometria, documento, simulação e bindings. O `Vision3DEditor` é importado com `React.lazy` pela aplicação. Three.js e os controles Orbit/Transform entram somente no chunk da Visão 3D; painéis tradicionais não criam renderer WebGL.

## Fluxo

1. `SceneSerializer` valida importação/exportação contra schema versão 2, migra cenas da versão 1 sem descartar objetos/bindings, valida referências de portas/conexões, limita a 500 objetos e 5 MB. `connections` é opcional para preservar documentos v2 anteriores.
2. `SceneEngine` cria um renderer para o elemento host, câmera, luzes, helpers, controles e objetos.
3. `EquipmentFactory` monta geometrias independentes por equipamento.
4. `MockDataProvider` fornece amostras locais; `GrafanaDataAdapter` reutiliza `getPiPointsCurrentValues` e `getPiTrendsHistoryForRange` de `src/pi/piDataSource.ts`, resolvendo o datasource/permissões no Grafana existente. `DataNormalizer` conserva tipo, qualidade desconhecida e ausência.
5. `DataSubscriptionManager` coordena o polling configurável, evita sobreposição, cancela publicações obsoletas e limpa o timer ao trocar modo/desmontar. O datasource PI agrupa/deduplica as requisições conforme `src/pi/dataQueryPolicy.ts`.
6. `BindingEngine` limita destinos por tipo de equipamento, valida qualidade/idade, transformações numéricas e mapeamento explícito de strings. Overlays HTML persistentes projetam posições a 10 Hz e escondem tags fora do frustum/viewport. O loop gráfico não consulta fontes; atualiza objetos existentes e publica FPS/draw calls uma vez por segundo.

Não há `eval`, iframe ou carregamento de código customizado. Importação de cena trata texto como dados e rejeita propriedades fora do contrato.

## Persistência

Exportar/importar JSON funciona sem backend e inclui as ligações visuais. **Salvar local** mantém a cena no `localStorage` do navegador, separada por perfil/navegador. Persistência no backend de displays, migração de formatos antigos e compartilhamento de cenas 3D ficam para fase posterior.

## Dados

`DataSample` mantém valor original, tipo, unidade, timestamp, timestamp de consulta, qualidade, estado, origem e diagnóstico. Online e Histórico reutilizam a infraestrutura PI existente em modo somente leitura. O projeto não possui endpoint de amostra de datasource Grafana genérico separado; a pesquisa PI existente usa o datasource PI configurado.

Ligações são metadados da cena e linhas visuais entre portas projetadas. Não alimentam o `DataSubscriptionManager` nem simulam continuidade hidráulica/mecânica; apenas bindings explícitos alteram atributos de um equipamento.
# Biblioteca industrial (Fase 3)

`equipment/EquipmentRegistry.ts` centraliza os 30 tipos, categorias, limites configuráveis, propriedades vinculáveis, animações e portas. O inspetor e a pesquisa da biblioteca são gerados a partir deste registro. `MaterialLibrary.ts` fornece presets de acabamento independentes da cor base. `EquipmentFactory.ts` cria geometrias procedurais em famílias reutilizadas, e o `SceneEngine` atualiza os atributos vinculados sem consultas de dados no frame gráfico. Materiais e geometrias permanecem próprios de cada equipamento para permitir descarte isolado.

As propriedades de equipamento são campos declarativos de `SceneBindingProperty` e são checadas pelo BindingEngine e serializer. A versão do schema continua 2: `parameters`, `materialPreset` e `connections` são opcionais para preservar cenas anteriores; os novos tipos passam a ser aceitos no schema atual. Nenhuma expressão executável ou referência a objetos internos do Three.js é aceita pelo documento.
