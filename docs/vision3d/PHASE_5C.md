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

O campo `origin` também reconhece `pi`, `expression` e `runtime` para evolução compatível. A Fase 5C.2 oferece `pi` apenas junto de uma referência de tag validada; `expression` e `runtime` continuam reservados para incrementos posteriores.

## Entrega 5C.2 — bindings PI para propriedades operacionais

- Schema v8 mantém compatibilidade com documentos v1–v7. Vínculos PI armazenam somente a referência da fonte/tag e opções validadas; nunca credenciais, tokens, leituras atuais, timers ou estado de runtime.
- O inspetor da Visão 3D reutiliza `PiPointSearch`, `createPiPointBinding`, `GrafanaDataAdapter` e `DataSubscriptionManager`. Seleção PI é aplicada junto com a tag, evitando persistir bindings incompletos.
- Propriedades não vetoriais aceitam um vínculo. Vetores aceitam vínculos independentes X/Y/Z. A configuração é por instância e mantém o valor recebido em estado transitório.
- Conversões implementadas: direta, linear, multiplicação, divisão, limitação e escala linear. `stateMap` permite mapear estados PI para booleanos, texto, enums, estados e cores válidos. Valores de tipo incompatível ou fora das restrições são sinalizados como `conversion-error`; não viram zero/normal.
- Qualidade runtime distingue válido, incerto, qualidade desconhecida, bad quality, desatualizado, tag sem dado, indisponibilidade, acesso negado, timeout, rate limit, erro de conversão, fallback e valor inicial. Fallback e valor mantido não são reportados como medição PI válida. O resumo do objeto publicado exibe valor, unidade, qualidade, timestamp e estado.
- A leitura automática fica suspensa em simulação. Online e histórico usam os leitores atuais. O histórico seleciona o ponto/estado mais próximo do instante solicitado pelo leitor existente; isto não implementa reprodução temporal.
- `loadPiSamples` agrupa a consulta existente por chave de fonte + servidor/caminho + tag e distribui amostras aos campos dos vínculos. O deduplicador só vive durante uma chamada autorizada; não há cache global entre organizações/sessões. Cada instância mantém seu campo e valor próprios. A frequência por vínculo respeita 5, 10, 30 ou 60 segundos, além do polling já configurado. O SceneEngine não consulta PI por frame.
- `DataSubscriptionManager` cancela/ignora resultados antigos ao trocar subscriptions e o componente publicado interrompe a subscription ao desmontar/trocar cena. O teste manual de um vínculo usa uma chamada isolada do mesmo adaptador.
- PI permanece exclusivamente leitura: sem rotas diretas, escrita, controle de PLC, JavaScript de bindings, mudança de CSP ou alteração do roteador global.

### Limites e homologação

- O controle de atualização é por vínculo, e consultas equivalentes são deduplicadas dentro de cada lote. Não foi introduzido cache compartilhado entre sessões, organizações ou contextos de autorização.
- A UI apresenta mapeamento e transformação escalar. Transformações aritméticas são pertinentes a números/vetores; booleanos, enums, cores, texto e estado devem usar mapeamento quando a tag não corresponder diretamente ao valor de destino.
- Testes sintéticos cobrem 10, 50, 100 e 250 instâncias. Quando compartilham a mesma tag, o adaptador faz uma chamada ao leitor para uma tag única e distribui as amostras por campo. O caso de 250 tags distintas envia uma única chamada em lote. O harness tem guarda ampla de 5 s para processamento em memória; não mede latência de rede, memória real ou FPS de GPU.
- A suíte com leitor simulado comprova conversões, qualidade, deduplicação, ciclo de vida e restauração serializada. Não comprova uma tag PI real ou permissões de uma conta no Grafana. Homologação real precisa de sessão autenticada e uma tag autorizada escolhida pela usuária.
- Roteiro: criar uma propriedade numérica, selecionar “Tag PI”, pesquisar e escolher uma tag autorizada, testar a leitura, revisar valor/unidade/qualidade/timestamp, salvar e reabrir. Repetir com outra instância, testar Simulação e Online, e validar bad quality/falha/fallback. Não usar tags reais até haver autorização explícita.

## Próximos incrementos necessários

1. **5C.3 — avaliador declarativo:** regras limitadas, comparações, AND/OR, transformação, prioridade, habilitação e saída visual transitória. Sem `eval`/`new Function`; regras recuperadas passam por validação.
2. **5C.4 — animações e eventos:** reutilizar `SceneEngine` e o ciclo de vida atual, sem alterar geometria-base nem escrever a cada frame no documento. Incluir limpeza ao pausar/trocar cena.
3. **5C.5 — HTML/CSS:** sanitizador HTML, bloqueio de handlers/scripts/URLs externas, CSS escopado, bindings por interpolação escapada e orçamento de conteúdo. JavaScript continua somente no QuickJS Worker allowlisted.
4. **5C.6 — interface/homologação:** overlays, estados e limites visuais, diagnóstico, exemplos industriais simulados, acessibilidade e testes em Grafana autenticado. Indicadores não são alarmes certificados.

## Entrega 5C.3 — regras declarativas

- Schema v9 adiciona regras persistidas por instância. Condições aceitam comparações numéricas, booleanas, textuais, enum/estado, cores, vetores (eixos/magnitude), qualidade e grupos AND/OR/NOT com limite de profundidade/quantidade. Regras não interpretam código nem texto como expressão.
- O avaliador puro reutilizado pelo editor e pelo painel nativo usa os estados transitórios existentes. Dado PI ausente/inválido fica indeterminado; qualidade explícita pode ser comparada. Simulado/fixo são informados ao inspetor. Desatualizado, fallback, incerto e qualidade desconhecida só podem alimentar comparações com permissão explícita da regra.
- A resolução por atributo escolhe prioridade numérica maior; empate usa ID da regra em ordem alfabética. Ações independentes coexistem e contadores mostram aplicação/sobrescrita. Saídas só alteram o runtime Three.js e os materiais isolados; não são persistidas nem geram histórico.
- O inspetor permite criar, editar, duplicar, apagar, habilitar/desabilitar, priorizar e testar regras por comparação, escolher equipamentos, subpartes/malhas de modelos personalizados e o indicador operacional, e copiar configurações somente para instâncias com referências de propriedades/alvos compatíveis. Remoção de propriedade referenciada é bloqueada com orientação para corrigir a regra.
- Transformações declarativas direta, linear limitada e mapa de estados ficam no schema e runtime. O formulário edita comparações e ações comuns; a árvore composta persistida e transformações completas não têm ainda um editor de cada folha. Alvos `subpart`/`material` apontam para nós de modelos personalizados (o alvo `material` atua no material da malha); o alvo `indicator` atualiza o texto de estado do equipamento.
- As ações implementadas no runtime do equipamento são cor, emissiva/intensidade, opacidade, visibilidade, escala, posição, rotação e texto de estado. Não há temporização nem controle industrial. Indicadores visuais não são alarmes certificados.

## Entrega 5C.4.1 — núcleo de animações declarativas

- Schema v10 acrescenta definições declarativas por instância. Migrações anteriores criam uma coleção vazia; a configuração persiste, mas o relógio, ângulo acumulado, pose transitória e estado de qualidade não são serializados.
- O `SceneEngine` executa `stepSceneAnimations` dentro do seu RAF já existente. O passo recebe delta limitado a 50 ms, usa o estado operacional recebido pelos leitores atuais e nunca inicia uma consulta PI. Ao suspender a aba, o loop atual é cancelado e o relógio recomeça sem delta acumulado.
- Tipos desta fatia: rotação contínua (RPM, graus/s ou radianos/s), posição angular, translação, movimento alternado senoidal e escala por eixo. Origem aceita valor fixo, propriedade operacional ou tempo; as condições reutilizam `evaluateBehaviorCondition` de 5C.3. Há mapeamento limitado, direção, prioridade, suavização e política de qualidade.
- Resolução entre animações é determinística: prioridade maior vence e empate usa ID alfabético; animações em eixos diferentes se compõem. A ação estática de regra prevalece sobre animação no mesmo atributo do equipamento. Transformações de raiz e nós de modelos personalizados são aplicadas como override transitório e restauradas antes de reavaliar o frame. Alterações de configuração continuam passando pelo documento/histórico normal, sem commit por frame.
- Leituras válidas incluem `valid`, `fixed`, `simulated` e `initial`. Stale, fallback, incerto e qualidade desconhecida exigem permissão da configuração. `suspend` preserva a última pose, `hold` usa o último valor válido e `restore` deixa o objeto voltar à pose base. Condição falsa também restaura a pose base.
- O inspetor permite criar, editar, habilitar/desabilitar, duplicar, excluir e copiar animações para equipamentos compatíveis. A UI configura tipo, alvo de raiz/nó personalizado, eixo, origem, faixa, unidade, limites, suavização, frequência, prioridade, qualidade e uma condição já definida no editor de regras.
- Limites desta entrega: não há pivô configurável, aceleração/desaceleração, cor/emissão/transparência animadas, partículas/fluxo, ciclo de produtos de esteira, hierarquia de juntas de robô, indicadores temporais, cena demonstrativa importável, pausa individual da prévia ou painel de diagnóstico completo das animações. Nós selecionáveis de subparte dependem de modelo personalizado com IDs estáveis; não se presume eixo/subparte nos modelos nativos. Não considerar a 5C.4 inteira homologada até concluir esses módulos e testar no Grafana.
- Testes da fatia cobrem integração RPM independente de 30/60/120 FPS, clamp de delta, mapeamento, oscilação, escala, prioridade, condição compartilhada, qualidade inválida, restauração, validação e ausência de mutação no documento. Esses testes são harness; não medem FPS de GPU ou rede PI real.

## Entrega 5C.4.2 — subpartes, pivôs e movimento gradual

- Schema v11 aceita pivô local em nó de modelo personalizado. O runtime compõe `T(posição + pivô) · R · S · T(-pivô)`, mantendo a geometria na mesma posição quando o pivô é criado/alterado e fazendo a rotação ao redor do ponto configurado. Portas personalizadas usam a mesma composição ao calcular posição/direção.
- O modelador já persistia `parentId` com limite de profundidade 12 e validação topológica sem ciclos; os nós continuam hierárquicos. Cada instância do modelo cria seus próprios wrappers/transforms Three.js; geometria e material compartilhados permanecem sem estado mutável de animação.
- O catálogo agora expõe IDs semânticos estáveis onde a geometria nativa já é separada: eixo do motor, espiras da bobina, rolo industrial, disco da válvula borboleta, haste do cilindro hidráulico, hélice/ventilador e eixo de bombas, além do carro/cabos de ponte rolante e talha. A UI cria animação no alvo nativo; o runtime aplica o delta somente naquele objeto. Alvos nativos aceitam o tipo/capacidade e eixo definidos pelo modelo. Configurar movimento nativo desativa a animação legada concorrente da instância para impedir rotação dupla.
- Rotação contínua ganhou rampas visuais de aceleração/desaceleração em segundos, integradas ao delta já limitado. Zero mantém resposta imediata. Valores da propriedade continuam sendo referência visual; não são medição nem controle de velocidade física. Comando de parada por condição falsa restaura a pose de imediato; a desaceleração gradual deve ser dirigida por uma propriedade numérica que cai até zero.
- A prévia da cena tem Testar, Pausar, Retomar, Parar/restaurar e Reiniciar. Pausar congela a pose transitória; parar restaura a pose original e limpa o relógio. A prévia ainda não pausa uma animação isolada nem cria controles simulados por articulação.
- Pivôs editáveis pelo inspetor estão disponíveis em modelos personalizados; gizmo usa a origem do wrapper como pivô. Em modelos nativos, os pivôs atuais são as origens locais existentes da geometria e não são editáveis nesta fatia. Hierarquia articulada configurável está disponível no modelador personalizado existente, mas não foi criada uma hierarquia de juntas para cada modelo nativo.
- Não adaptados nesta fatia: esferas/haste das válvulas esfera/gaveta, roletes individuais e correia, pivôs do tanque/conteúdo, atuadores adicionais e articulações de robô (não há modelo nativo de robô no catálogo atual). Não há presets industriais importáveis, limites mecânicos editáveis por subparte, diagnóstico consolidado nem FPS autenticado.
- Painel nativo independente reutiliza `SceneEngine` e schema compartilhados; não acrescenta consulta nem escrita PI. Os testes são harness e não substituem validação visual autenticada.

### Próximas fatias

## Entrega 5C.4.3A — efeitos visuais declarativos

- Schema v12 mantém migração dos documentos v11 e anteriores. As animações existentes agora aceitam cor, emissão, opacidade e visibilidade, com origem fixa, tempo ou propriedade operacional, faixa numérica, suavização, condição, prioridade e política de qualidade.
- Cor usa interpolação linear por canal RGB com 2 a 8 pontos persistidos em valores de origem crescentes. Emissão configura cor e intensidade limitada a 0–10; opacidade fica entre 0 e 1; visibilidade usa saída limitada e limiar de 0,5. O runtime não grava materiais ou visibilidade transitórios no documento.
- Os alvos continuam usando o editor/runtime comum: equipamento inteiro, nó personalizado ou subparte nativa estável. O `SceneEngine` compartilha o RAF e `RuntimeMaterialScope` isola materiais compartilhados por instância. Regras estáticas continuam vencendo no mesmo atributo; atributos independentes podem coexistir.
- Bad quality, stale, fallback e ausência seguem `qualityPolicy` e `allowStaleOrFallback`. `restore` remove a saída animada; `hold` mantém o último valor aplicável. Pausar conserva a aparência atual; parar, trocar de cena ou desmontar restaura valores e referências de material.
- Testes de harness cobrem interpolação multi-stop, composição de cor/emissão/opacidade, conflito por prioridade, qualidade, validação, isolamento e restauração. Não há homologação visual autenticada nesta fatia.
- Um benchmark de avaliação de saída (não aplica mutações a materiais Three.js) executou 40/200/400/1000 efeitos em 10/50/100/250 objetos, 120 passos por cena: uma execução da suíte mediu 67,89/279,44/556,24/3421,21 ms. A medição de 250 objetos variou bastante sob carga concorrente; não é FPS nem comparação equivalente ao benchmark de movimento anterior.

## Entrega 5C.4.3B — trajetos, transporte e fluxo (incremento integrado)

- Schema v13 aceita configurações persistidas de transporte e fluxo, migrando v12 e versões anteriores sem alterar propriedades/animações existentes. Transporte só valida em esteira/mesa de roletes; fluxo referencia um UID de rota persistida e rotas ausentes são rejeitadas pelo validador de cena.
- `ScenePath` cria tabelas acumuladas de distância, ignora segmentos degenerados, valida valores finitos/limites, interpola por comprimento e oferece tangente e sentido reversível. Rotas de fluxo usam amostragem Catmull–Rom centripetal densificada em 12 trechos por segmento, igual à representação visual do tubo. O cache é fraco por objeto de configuração/rota.
- A esteira de roletes nativa passou de uma única malha instanciada para 13 meshes com geometria/material compartilhados e IDs semânticos `roller-01`…`roller-13`. Cada rolete pode receber rotação declarativa própria sem girar a estrutura; o editor adiciona as 13 animações sincronizadas em uma ação. A rotação aceita RPM, graus/s, rad/s ou m/s convertidos por `ω = velocidade / raio × fator visual`; o raio precisa ser positivo e o fator é limitado/configurável. A conversão é visual e não controla equipamento.
- O editor aceita `transport` e `flow`, seleção de rota, forma visual, quantidade (máx. 32 por animação), espaçamento, velocidade fixa ou conversão da propriedade operacional para m/s, sentido, posição lateral/altura, repetição, cor e opacidade. Presets reutilizáveis inserem configurações simuladas de placas, bobinas e fluxo. Condições são avaliadas com `evaluateBehaviorCondition`; o runtime lê apenas `OperationalPropertyRuntime`, sem leitor PI próprio. Velocidade negativa inverte a progressão mantendo a posição contínua no momento da inversão.
- O mesmo loop `SceneEngine` do editor e do painel operacional cria e atualiza meshes transitórios, aplica transformações da esteira e usa as coordenadas/tangentes da rota para marcadores de tubo. Não há escrita no documento durante o movimento. Pausar congela a distância; parar restaura/esconde o conteúdo transitório; trocar cena/desmontar libera grupos e recursos de geometria/material. Limites: 32 itens por animação e 256 itens visíveis por cena; o diagnóstico de cena informa trajetos, animações, produtos/marcadores, referências inválidas, limites e pausas.
- Qualidade inválida não é tratada como vazão zero válida. `suspend` congela a posição com indicação âmbar; `hold` continua com a última velocidade aprovada e indicação âmbar; `restore` esconde os itens. `valid`, `fixed`, `simulated` e `initial` são diferenciados no estado de runtime; stale/fallback só entram se a política permitir. Exemplo PI continua sendo somente leitura e não consulta por frame.
- Exemplos configuráveis no editor: esteira de placas (`transport`, placa, property `lineSpeed`, 5 itens, repetição); esteira de bobinas (trocar forma para bobina e ajustar espaçamento/altura); tubo curvo (`flow`, escolher rota, setas/pontos, velocidade propriedade `flowRate`, sentido por valor negativo). São configurações simuladas; não foram inseridas em cenas de trabalho.
- Harness cobre segmentos de comprimentos diferentes, curva, sentido/tangente, ciclo, pausa, qualidade, limites, referências de rota, independência de instâncias, persistência e migração. O benchmark Node registra 10/50/100/250 instâncias, itens ativos e tempo de avaliação; não mede renderização, FPS real, memória GPU nem prova integração visual autenticada. O teste de runtime no Grafana ainda é necessário.

### Pendências restantes da 5C.4.3

- A calibração operacional de raio/fator para cada modelo e a amarração opcional de velocidades e sentido de produtos diretamente ao mesmo sinal de roletes; propriedades discretas dedicadas (`ligado`, falha) além das condições gerais; teste visual real de esteiras/produtos/fluxo no Grafana autenticado.
- Produtos personalizados, mapeamento abrangente de bindings no painel, diagnóstico de qualidade por produto/rota e teste de descarte com ciclos reais repetidos de troca de cena no Chromium.
- A conversão m/s de roletes é opt-in; fatores e raios usam valores configurados pela usuária, sem calibração industrial presumida. Os 13 meshes separados elevam draw calls comparados à antiga malha instanciada; a medição Node não quantifica esse custo de GPU.
- Conteúdo ancorado e nível configurável em tanques.
- Separação e hierarquia de articulações para robôs, pivôs nativos editáveis por instância, limites visuais por alvo e sliders simulados individuais.
- Diagnóstico consolidado de alvos, qualidade, conflitos e limites; cenários sintéticos de esteiras/fluxo/tanques/robôs e homologação visual no Grafana.
- O painel independente usa o mesmo runtime e schema; ainda faltam as configurações de processo acima. Sem escrita PI, controle físico, CFD ou execução automática de código.

**5C.4.3C (futura):** conteúdo de tanques com nível ancorado e animação de válvulas esfera/gaveta.

**5C.4.3D (futura):** robôs articulados, pivôs nativos por instância, limites e controles simulados. O catálogo nativo atual não contém um modelo de robô; essa lacuna deve ser resolvida antes de prometer articulação nativa.

**5C.4.4 (futura):** cena demonstrativa industrial importável, consolidação, otimização e homologação final autenticada. Não iniciada nesta entrega. A Fase 5C.5 e a Fase 6 continuam fora de escopo.

## Segurança e API

O código JavaScript salvo permanece inerte. Execução requer ação explícita da usuária na sessão, no runtime QuickJS/Worker atual com API allowlisted e limites já existentes. A Fase 5C.1 não amplia a API. Nenhuma referência a `window`, `document`, filesystem, credenciais, rede arbitrária, Three.js irrestrito ou escrita industrial deve ser adicionada.

## Validação e homologação

Para 5C.2, executar typecheck, testes focados e completos, lint, `check:scripts`, `go test ./...`, build e `validate-build.py verify`. Harness valida o contrato e o inspetor, mas não prova leitura PI real nem homologação operacional no Grafana. A usuária confirmou que abertura automática de dashboards 2D e 3D funciona no Grafana real; essa confirmação manual está registrada em `GRAFANA_OPERATIONAL_VIEW.md`. Nova homologação PI exige sessão autorizada e não deve compartilhar tokens ou senhas.

## Exemplos

No inspetor de qualquer equipamento, adicione propriedades para `temperatura` (número, °C), `ligado` (booleano), `modoOperacao` (enumeração) e `posicao` (vetor). Nesta fatia os valores são fixos ou simulados; não associar nomes de exemplo a tags reais. A biblioteca e os exemplos existentes permanecem sem associação industrial automática.
