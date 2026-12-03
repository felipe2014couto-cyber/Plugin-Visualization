# Desempenho e medições

## Benchmark isolado do motor

O harness `scripts/dev/benchmark-vision3d.cjs` empacota os arquivos de produção `SceneEngine` e `EquipmentFactory` e monta cenas simuladas com 25, 50, 100, 250 e 500 equipamentos. Nenhum datasource é consultado. O Chromium headless usa WebGL por software (SwiftShader), logo estes dados **não** representam a UI do Grafana, uma GPU física ou desempenho em produção.

Execução registrada em 2026-12-02: Node 20.20.2, Playwright Chromium 141.0.7390.37, viewport 1440×900, 1 rodada por tamanho, 1.500 ms de aquecimento e 5.000 ms de amostragem. O bundle do harness carregou em 485 ms. FPS médio = 1000/frame time médio; FPS mínimo = inverso do maior intervalo de frame observado; throughput = frames observados por segundo de amostragem. Heap é `performance.memory` antes/depois do descarte. CPU e RSS incluem o processo Node e descendentes Chromium; CPU foi normalizada pelo número de CPUs lógicas.

| Objetos | FPS médio | FPS mínimo | Throughput FPS | Frame médio (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Draw calls | Triângulos | Geometrias | Materiais | Heap antes (MiB) | Heap após (MiB) | CPU máquina (%) | RSS pico (MiB) | Build da cena (ms) | Primeiro frame (ms) | Desmontagem (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 25 | 0,52 | 0,26 | 0,40 | 1941,55 | 16,60 | 3866,50 | 3866,50 | 214 | 32.092 | 214 | 276 | 12,56 | 8,64 | 43,00 | 833,07 | 508,00 | 434,27 | 27.822,90 |
| 50 | 2,35 | 0,52 | 1,99 | 424,99 | 66,60 | 1933,30 | 1933,30 | 408 | 68.270 | 408 | 500 | 25,05 | 13,38 | 34,81 | 752,43 | 713,00 | 734,75 | 27.228,60 |
| 100 | 3,48 | 0,31 | 3,19 | 287,49 | 33,40 | 3266,50 | 3266,50 | 819 | 132.734 | 819 | 989 | 41,27 | 22,28 | 36,88 | 773,75 | 911,50 | 901,71 | 48.842,00 |
| 250 | 2,63 | 1,54 | 2,54 | 380,76 | 350,00 | 650,00 | 650,00 | 2.097 | 336.476 | 2.097 | 2.479 | 82,78 | 41,60 | 33,18 | 886,73 | 1.389,10 | 1.401,38 | 82.791,90 |
| 500 | 1,61 | 1,15 | 1,43 | 622,89 | 516,70 | 866,60 | 866,60 | 4.214 | 684.652 | 4.214 | 4.970 | 144,62 | 83,71 | 33,18 | 1.046,93 | 3.578,90 | 3.556,46 | 95.785,60 |

Renderer observado: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`. Console/page errors: zero. Três ciclos adicionais abriram e fecharam uma cena de 25 equipamentos; o heap após GC foi menor que antes do descarte em cada ciclo (24,20→16,72 MB; 18,50→12,62 MB; 17,43→14,84 MB). Isto não prova ausência de vazamento: foram somente três ciclos e o processo teve pressão de swap.

### Qualidade e limite dos dados

Esta foi uma única rodada. Durante a execução a máquina apresentou pressão de CPU (load average próximo a 4 em 8 CPUs lógicas) e swap ocupado (~3,6 GiB de 4 GiB). Os percentis extremos e FPS não monotônicos indicam pausas do host; os tempos de desmontagem também são altos e variáveis. Não usar estes números para aprovar capacidade, comparar hardware ou definir SLOs. Repetir três ou mais rodadas em host ocioso, coletar mediana e repetir no Grafana autenticado antes da homologação final.

Uma otimização foi aplicada em `ResourceManager`: geometrias, materiais e texturas compartilhados na cena são descartados uma única vez, evitando chamadas duplicadas ao `dispose()`. Teste unitário comprova o descarte único para três malhas que compartilham recursos. A medição de parede não mostrou redução consistente, portanto nenhum ganho de desempenho é alegado. Os milhares de draw calls em 250/500 objetos seguem como investigação; instancing global exigiria preservar seleção, transformações e animações individuais e não foi aplicado sem validação.

O painel do usuário mostrou anteriormente uma cena de demonstração com 11 equipamentos, 60 FPS e 58 draw calls. É uma observação pontual de uma sessão diferente, não parte deste benchmark, sem percentis, ambiente de renderer ou coleta de processo.

## Auditoria do pacote

O diretório local contém 91 SVGs e o catálogo declara os símbolos correspondentes; não foi detectada duplicidade byte a byte. Alguns SVGs individuais têm cerca de 2,3 MB. São recursos referenciados e não foram removidos. A Visão 3D é carregada dinamicamente; não há evidência de antecipação do carregamento nos displays 2D. O pacote instalado inclui esses ativos, devendo-se medir compressão e transferência no servidor antes de recomendar mudanças.

O limite do serializer permanece em 500 objetos.

## Harness atualizado e comparação desta revisão

O harness agora exige pelo menos três rodadas por tamanho, embaralha a ordem com seed fixa, aguarda intervalo configurável, amostra os intervalos reais entre chamadas de render e escreve `report.json`, `report.csv`, `report.md` e captura. Cada rodada registra renderer, métricas Three.js, memória do processo Node/Chromium e snapshots do host (RAM disponível, swap, PSI, load average e processos concorrentes). Os tempos de liberação Three.js, `WebGLRenderer.dispose`, perda de contexto, remoção do canvas, dispose total do engine, GC e espera/limpeza do harness são campos distintos.

O Chromium foi iniciado com sucesso após a instalação das bibliotecas faltantes. Em 2026-12-03, baseline `99b296d` foi medido em worktree isolado com viewport 1440×900, seed 20261202, três repetições por tamanho, aquecimento de 1.500 ms, amostra de 8.000 ms e intervalo de 1.000 ms. O renderer foi SwiftShader e houve zero erros de página. A máquina apresentou pressão de CPU/swap e esperas muito altas, por isso os dados são exploratórios. A API de tempos de descarte ainda não existia no baseline; seus subtempos aparecem como `n/a`. A revisão `bcf3594` foi executada com o mesmo harness e parâmetros; a comparação estará documentada abaixo. Nenhuma rodada simula Grafana autenticado ou GPU física.

Medianas das três rodadas, calculadas sobre os valores por rodada. `p95` é o percentil 95 do frame time de cada execução; não comparar diferenças pequenas com a variância observada.

| Objetos | FPS médio por rodada: base → otimizada | p95 ms: base → otimizada | Geometrias: base → otimizada | Materiais: base → otimizada | Descarte de recursos ms: base → otimizada | Desmontagem do engine ms: base → otimizada |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 25 | 0,66 → 0,90 | 3.207,5 → 2.534,4 | 215 → 83 | 276 → 115 | n/a → 23,7 | 23.310,7 → 19.588,2 |
| 50 | 0,61 → 0,77 | 2.503,1 → 2.580,7 | 408 → 94 | 500 → 134 | n/a → 8,8 | 29.550,2 → 25.498,0 |
| 100 | 3,37 → 1,13 | 1.979,3 → 3.085,8 | 819 → 94 | 989 → 150 | n/a → 28,7 | 29.842,5 → 39.244,5 |
| 250 | 2,05 → 2,16 | 3.215,1 → 3.664,1 | 2.097 → 94 | 2.479 → 200 | n/a → 148,3 | 94.070,9 → 72.910,4 |
| 500 | 1,54 → 4,14 | 1.567,8 → 503,9 | 4.214 → 94 | 4.970 → 284 | n/a → 61,3 | 134.027,3 → 121.340,4 |

O ponto consistente é a reutilização de geometria: a contagem Three.js caiu de milhares para 83–94, enquanto draw calls e triângulos permaneceram iguais por tamanho (a cena ainda desenha cada equipamento individualmente). Materiais também caíram. O carregamento do bundle passou de 772,5 ms para 357,5 ms nesta coleta, mas é uma única medida sob pressão. O FPS e p95 não mostram uma melhora estável em todos os tamanhos; no teste de 100 equipamentos a revisão otimizada foi pior. A desmontagem continua dominada por `forceContextLoss`/driver: por exemplo, 121 s na mediana de 500 equipamentos. A máquina reportou swap em ~50,3–50,9%, uso de CPU do Chromium e host sob pressão nas 30 rodadas. Não declarar ganho de FPS, capacidade ou homologação com estes números.

Os arquivos completos de cada rodada incluem JSON com amostras, CPU, RSS, RAM disponível, swap, PSI, processos e tempos de teardown; CSV e Markdown agregados e captura da cena isolada: [baseline 99b296d](benchmarks/99b296d/report.md) e [otimizada bcf3594](benchmarks/bcf3594/report.md). As capturas são do harness de motor isolado, não do Grafana.

O harness marca pressão elevada (swap >= 50%, PSI CPU >= 20% ou PSI memory full >= 1%); medições assim são exploratórias e não devem ser convertidas em promessa de capacidade.

## Suíte automatizada desta revisão

Em 2026-12-02, `npm run test:ci -- --no-coverage --json --outputFile=/tmp/vision3d-phase3-jest.json` terminou em Node 20.20.2 com a configuração padrão de quatro workers: 117/125 suítes, 1.319/1.364 testes aprovados e 45 falhas. As falhas ocorreram em `PiPointSearch`, `DisplayEditor`, `piVisionConverter`, `MiniSheetsSipDialog`, `ValueElementView`, `valueRuntime`, `MiniSheetsPanel` e `App`; apareceram timeouts de testes extensos, verificações de cor/conversão já fora do motor 3D e avisos de `act()`/teardown. Nenhum arquivo dessas suítes foi alterado nesta otimização. O histórico anterior documentava 40 falhas em 1.360 testes. Como as execuções são de revisões/condições diferentes, a variação não prova regressão nem equivalência; os testes focados do motor/cache/perfis passaram, sem regressão localizada nessas funcionalidades.
# Novos custos 4C

Rotas são reconstruídas individualmente quando sua assinatura muda; editar metadados ainda reconstrói a malha da rota correspondente. A geometria é limitada pelo validador de schema (2.000 pontos totais e 500 entidades combinadas). Snap de portas examina portas compatíveis no movimento; colisão AABB é executada no fluxo de prévia de inserção. Não foi feito novo benchmark comparativo específico da Fase 4C nesta entrega; os resultados SwiftShader anteriores permanecem exploratórios e não são extrapolados.
