# Desenvolvimento

Pré-requisitos: Node.js 20 ou superior e npm conforme `packageManager` no `package.json`.

Para recuperar ou migrar a máquina de desenvolvimento, siga [configuração do ambiente](ENVIRONMENT_SETUP.md). Os scripts `scripts/dev/check-environment.sh`, `scripts/dev/build-plugin.sh` e `scripts/dev/install-local-plugin.sh` verificam ferramentas, constroem frontend/backend e atualizam uma instância Grafana local com backup.

```bash
npm ci
npm run typecheck
npm run test:ci
npm run lint
npm run build
```

O `npm run dev` acompanha o plugin por webpack segundo a configuração atual do repositório. Para usar a integração, configure no Grafana um datasource PI já suportado pelo projeto e com acesso autorizado; a busca PI usa o datasource atual resolvido pelo app. Use **Online** para snapshots, escolha 5, 10, 30 ou 60 segundos e **Histórico** para consultar o instante escolhido. A integração 3D não fornece credenciais nem cria datasource.

Na barra da Visão 3D, os perfis gráficos Automático, Econômico, Balanceado e Alta qualidade alteram pixel ratio, frequência máxima de renderização e sombras; a preferência é local ao navegador e não viaja no JSON da cena. O painel Diagnóstico mostra renderer e contadores gráficos. O relatório copiado contém apenas métricas, perfil e data, nunca cena, bindings, nomes de tags ou endpoints.

Para homologar localmente, `docker-compose.yaml` usa Grafana 12; o manifesto declara suporte a partir de 9.3.16. `npm run server` exige Docker disponível e um build prévio (`npm run build`). A execução do Grafana local deve usar apenas datasource/fixtures de desenvolvimento. Os testes Jest cobrem schema, normalização, bindings e cancelamento; eles não homologam conexão PI real nem WebGL do Grafana.

## Ferramentas de edição 3D

Na Fase 4A, a hierarquia permite selecionar vários objetos com Ctrl/Shift, selecionar todos, limpar, agrupar/desagrupar, duplicar e excluir. Selecione múltiplos objetos e use o gizmo para uma transformação conjunta. O painel esquerdo permite criar camadas, selecionar seus objetos e alternar visibilidade/bloqueio; duplo clique em nome de camada ou grupo permite renomear. Grupos podem ser ocultos ou bloqueados. Sliders no topo dos painéis ajustam suas larguras.

Atalhos: W move, E rotaciona, R escala, Delete/Backspace exclui, Ctrl+D duplica, Ctrl+G agrupa, Ctrl+Shift+G desagrupa, Ctrl+Z desfaz, Ctrl+Shift+Z ou Ctrl+Y refaz e Escape limpa seleção. Os atalhos são ignorados quando o foco está em input, textarea, select ou conteúdo editável.

Desfazer/refazer mantém até 30 snapshots ou 20 MB (o limite menor), incluindo a cena serializada. Transformações do gizmo geram uma entrada ao concluir o gesto. O histórico não captura polling ou amostras PI. Drag and drop, clipboard, snap, alinhamento/distribuição e seleção por retângulo ainda pertencem à Fase 4B.

Ao adicionar um equipamento, atualize `EquipmentType`, `createSceneObject`, `EquipmentFactory` e os testes. Geometrias e materiais imutáveis são liberados por referência; isole todo material alterado por binding/animação. Instancing atual só vale para partes repetidas internas a um equipamento.
# Validação da biblioteca

`npx jest src/vision3d --runInBand --no-coverage` cobre o registro dos 30 tipos, construção procedural, portas e round-trip do serializer. Use também `npm run typecheck`, lint focado, `npm run build` e `npm run build:public-panel`. O smoke test no navegador e a medição de performance devem indicar versão do Grafana e se o WebGL usa GPU física ou software.

O harness quantitativo `scripts/dev/benchmark-vision3d.cjs` usa Playwright Chromium local e empacota o motor/fábricas do projeto. Aponte `PLAYWRIGHT_MODULE` para o caminho absoluto do pacote Playwright e passe o diretório de saída como primeiro argumento. Por padrão são feitas três rodadas por tamanho, seed e ordem reprodutíveis, intervalo de 1 s, aquecimento de 1,5 s e amostra de 8 s. `VISION3D_BENCHMARK_REPETITIONS` aceita no mínimo três; `VISION3D_BENCHMARK_SEED`, `VISION3D_BENCHMARK_INTERVAL_MS`, `VISION3D_BENCHMARK_WARMUP_MS` e `VISION3D_BENCHMARK_SAMPLE_MS` ajustam o ensaio. O harness produz JSON, CSV, Markdown, captura e três ciclos de abrir/fechar. Ele separa descarte de recursos, dispose do renderer, perda de contexto, remoção do canvas, GC e limpeza do navegador, além de registrar CPU/RAM/swap/pressão/processos do host. Para obter resultados separados por tamanho, execute com uma pasta de saída própria por revisão. SwiftShader não substitui homologação em GPU física ou Grafana; confira as limitações em `PERFORMANCE.md`.
