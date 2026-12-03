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

Após instalar `libatk1.0-0t64`, o Chromium ainda não inicia: `ldd` encontrou `libatk-bridge-2.0.so.0`, `libatspi.so.0`, `libXdamage.so.1` e `libasound.so.2` ausentes. Os pacotes Ubuntu correspondentes são `libatk-bridge2.0-0t64`, `libatspi2.0-0t64`, `libxdamage1` e `libasound2t64`. Não foi feita instalação automática. Portanto, **não há números pós-otimização nem comparação equivalente antes/depois** nesta execução. A tabela acima é somente o baseline histórico de uma rodada, com amostragem/metodologia diferentes e sob pressão; ela não pode ser subtraída nem comparada diretamente com uma futura execução tripla. Também não há evidência desta rodada para declarar capacidade, redução percentual ou homologação de GPU física.

Com as bibliotecas disponíveis, executar `scripts/dev/benchmark-vision3d.cjs` uma vez na revisão `99b296d` e outra em `bcf3594`, em checkout separado e com versões idênticas de Node/Playwright. Manter viewport 1440×900, seed 20261202, 3 repetições, aquecimento 1500 ms, amostragem 8000 ms e intervalo 1000 ms. O harness cria 15 rodadas para os cinco tamanhos, usa SwiftShader, grava JSON/CSV/Markdown e faz ciclos de descarte. Compare as medianas e registre renderer e pressão do host; a medição não homologa GPU física.

Quando o host possuir as bibliotecas Chromium, rode o mesmo commit-base e a revisão otimizada com versões iguais do Node/Playwright, mesmo seed, mesmos flags, viewport, perfil, aquecimento, amostra e intervalo; salve em diretórios separados. Execute três ou mais rodadas. O próprio harness marca pressão elevada (swap >= 50%, PSI CPU >= 20% ou PSI memory full >= 1%) e tais medições devem ser tratadas como exploratórias.

## Suíte automatizada desta revisão

Em 2026-12-02, `npm run test:ci -- --no-coverage --json --outputFile=/tmp/vision3d-phase3-jest.json` terminou em Node 20.20.2 com a configuração padrão de quatro workers: 117/125 suítes, 1.319/1.364 testes aprovados e 45 falhas. As falhas ocorreram em `PiPointSearch`, `DisplayEditor`, `piVisionConverter`, `MiniSheetsSipDialog`, `ValueElementView`, `valueRuntime`, `MiniSheetsPanel` e `App`; apareceram timeouts de testes extensos, verificações de cor/conversão já fora do motor 3D e avisos de `act()`/teardown. Nenhum arquivo dessas suítes foi alterado nesta otimização. O histórico anterior documentava 40 falhas em 1.360 testes. Como as execuções são de revisões/condições diferentes, a variação não prova regressão nem equivalência; os testes focados do motor/cache/perfis passaram, sem regressão localizada nessas funcionalidades.
