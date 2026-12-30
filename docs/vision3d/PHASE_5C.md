# Fase 5C — programação operacional e dados

## Objetivo e limites

A Fase 5C evolui a Visão 3D em incrementos compiláveis. Toda comunicação industrial permanece de leitura pelo `GrafanaDataAdapter` e pelos leitores PI já existentes. Nenhum incremento pode acrescentar acesso direto à rede, escrita PI, comando PLC, execução JS automática ao reabrir ou alteração da CSP. Dashboards 2D/3D continuam usando o salvamento e roteador já existentes.

## Entrega 5C.1

- Schema de cena v7 e migração automática de v1–v6.
- Propriedades operacionais independentes por equipamento/instância; até 32 por objeto.
- Tipos: número, texto, booleano, cor, enumeração, vetor e estado.
- Nome, descrição, valor inicial, unidade, limites numéricos, opções e origem fixa/simulação editáveis no inspetor.
- Validação estrita de IDs, valores finitos, faixas, enumerações e limites de tamanho antes da persistência.
- Valores iniciais são configuração/fallback; amostras ao vivo, qualidade e timestamps continuam transitórios e não são gravados como estado de processo.
- Testes de migração, validação, independência entre instâncias e persistência através do editor.

O campo `origin` também reconhece `pi`, `expression` e `runtime` para evolução compatível, mas a UI não os oferece nesta entrega. Selecionar/configurar esses recursos antes de existir o fluxo correspondente produziria uma configuração sem efeito.

## Próximos incrementos necessários

1. **5C.2 — bindings de propriedade:** direcionar os bindings existentes a `operationalProperties`, reutilizar busca PI, agrupamento/cache/polling/cancelamento e qualidade já implementados, mantendo amostra atual separada do documento e fallback explicitamente identificado. Incluir testes com leitores simulados; sem carga contra PI industrial.
2. **5C.3 — avaliador declarativo:** regras limitadas, comparações, AND/OR, transformação, prioridade, habilitação e saída visual transitória. Sem `eval`/`new Function`; regras recuperadas passam por validação.
3. **5C.4 — animações e eventos:** reutilizar `SceneEngine` e o ciclo de vida atual, sem alterar geometria-base nem escrever a cada frame no documento. Incluir limpeza ao pausar/trocar cena.
4. **5C.5 — HTML/CSS:** sanitizador HTML, bloqueio de handlers/scripts/URLs externas, CSS escopado, bindings por interpolação escapada e orçamento de conteúdo. JavaScript continua somente no QuickJS Worker allowlisted.
5. **5C.6 — interface/homologação:** overlays, estados e limites visuais, diagnóstico, exemplos industriais simulados, acessibilidade e testes em Grafana autenticado. Indicadores não são alarmes certificados.

## Segurança e API

O código JavaScript salvo permanece inerte. Execução requer ação explícita da usuária na sessão, no runtime QuickJS/Worker atual com API allowlisted e limites já existentes. A Fase 5C.1 não amplia a API. Nenhuma referência a `window`, `document`, filesystem, credenciais, rede arbitrária, Three.js irrestrito ou escrita industrial deve ser adicionada.

## Validação e homologação

Para 5C.1, executar typecheck, testes focados e completos, lint, `check:scripts`, `go test ./...`, build e `validate-build.py verify`. Harness valida o contrato e o inspetor, mas não prova leitura PI real nem homologação operacional no Grafana. A usuária confirmou que abertura automática de dashboards 2D e 3D funciona no Grafana real; essa confirmação manual está registrada em `GRAFANA_OPERATIONAL_VIEW.md`. Nova homologação PI exige sessão autorizada e não deve compartilhar tokens ou senhas.

## Exemplos

No inspetor de qualquer equipamento, adicione propriedades para `temperatura` (número, °C), `ligado` (booleano), `modoOperacao` (enumeração) e `posicao` (vetor). Nesta fatia os valores são fixos ou simulados; não associar nomes de exemplo a tags reais. A biblioteca e os exemplos existentes permanecem sem associação industrial automática.
