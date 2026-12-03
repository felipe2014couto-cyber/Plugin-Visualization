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

Na Fase 4, a hierarquia permite selecionar vários objetos com Ctrl/Shift, agrupar/desagrupar, duplicar e excluir. Selecione vários e use o gizmo para transformar em torno do centro da seleção. O painel esquerdo cria camadas, alterna visibilidade/bloqueio, renomeia com duplo clique e move a seleção. O gizmo tem espaço local/global e snap configurável. Biblioteca: clique para inserir no local padrão ou arraste para o canvas; a prévia semitransparente segue o plano horizontal mundial Y=0 e Escape cancela. Soltar confirma uma única entrada de histórico. Sem raycast de superfícies nem consulta PI durante a prévia.

Seleção por área: ative o botão na barra e arraste sobre o viewport. A ferramenta testa o centro da caixa 3D projetada de cada objeto visível; objetos ocluídos também podem entrar na seleção porque não há teste de profundidade. Ctrl/Shift acrescenta à seleção atual. Bloqueados podem ser selecionados, mas não transformados. O modo de área suspende OrbitControls durante o gesto.

Os botões de alinhamento e distribuição operam nos limites espaciais reais no eixo escolhido. Alinhar início/centro/fim usa o objeto primário como referência quando ele está selecionado; distribuição mantém os objetos extremos fixos. Objetos bloqueados intermediários fazem a distribuição ser recusada. Clipboard é interno à sessão da página: Ctrl+C e Ctrl+V duplicam grupos e conexões internas com IDs novos. Por padrão, bindings PI não são copiados; habilite “Copiar vínculos ao duplicar” para permitir. “Duplicar sequência” aplica quantidade, eixo e offset em uma transação, respeitando 500 objetos.

Atalhos: W move, E rotaciona, R escala, F enquadra seleção, Ctrl+A seleciona todos, Ctrl+C/V copia/cola, Ctrl+D duplica, Ctrl+G agrupa, Ctrl+Shift+G desagrupa, Ctrl+Z desfaz, Ctrl+Shift+Z ou Ctrl+Y refaz. Delete/Backspace exclui. Escape cancela prévia de inserção/seleção por área ou limpa a seleção. Os atalhos são ignorados quando o foco está em input, textarea, select ou conteúdo editável. Consulte `SHORTCUTS.md`.

Desfazer/refazer mantém até 30 snapshots ou 20 MB (o limite menor), incluindo a cena serializada. Transformações do gizmo geram uma entrada ao concluir o gesto; alinhamento, distribuição, drop e sequência também confirmam uma única entrada. O histórico não captura polling ou amostras PI.

Ao adicionar um equipamento, atualize `EquipmentType`, `createSceneObject`, `EquipmentFactory` e os testes. Geometrias e materiais imutáveis são liberados por referência; isole todo material alterado por binding/animação. Instancing atual só vale para partes repetidas internas a um equipamento.
# Validação da biblioteca

`npx jest src/vision3d --runInBand --no-coverage` cobre o registro dos 30 tipos, construção procedural, portas e round-trip do serializer. Use também `npm run typecheck`, lint focado, `npm run build` e `npm run build:public-panel`. O smoke test no navegador e a medição de performance devem indicar versão do Grafana e se o WebGL usa GPU física ou software.

O harness quantitativo `scripts/dev/benchmark-vision3d.cjs` usa Playwright Chromium local e empacota o motor/fábricas do projeto. Aponte `PLAYWRIGHT_MODULE` para o caminho absoluto do pacote Playwright e passe o diretório de saída como primeiro argumento. Por padrão são feitas três rodadas por tamanho, seed e ordem reprodutíveis, intervalo de 1 s, aquecimento de 1,5 s e amostra de 8 s. `VISION3D_BENCHMARK_REPETITIONS` aceita no mínimo três; `VISION3D_BENCHMARK_SEED`, `VISION3D_BENCHMARK_INTERVAL_MS`, `VISION3D_BENCHMARK_WARMUP_MS` e `VISION3D_BENCHMARK_SAMPLE_MS` ajustam o ensaio. O harness produz JSON, CSV, Markdown, captura e três ciclos de abrir/fechar. Ele separa descarte de recursos, dispose do renderer, perda de contexto, remoção do canvas, GC e limpeza do navegador, além de registrar CPU/RAM/swap/pressão/processos do host. Para obter resultados separados por tamanho, execute com uma pasta de saída própria por revisão. SwiftShader não substitui homologação em GPU física ou Grafana; confira as limitações em `PERFORMANCE.md`.
# Desenvolvimento da Fase 4C

O schema atual é v4 com migração testada de v1/v2/v3. O inspetor edita trajetos por pontos mundiais; mudanças passam pelo histórico da cena e atualizam a rota no motor. Câmeras, ambiente e plano de trabalho fazem parte do documento; perfil gráfico fica em preferência local. As limitações funcionais e instruções da interface estão nas páginas específicas listadas em `ROADMAP.md`.

## Navegação e estado do editor

A troca de módulo do App não desmonta workspaces já visitados. O editor 3D recebe a propriedade `active` e pausa polling, simulação visual, posicionamento de overlays e renderização enquanto outro módulo está aberto. Ao voltar, o `SceneEngine` dimensiona o renderer e a câmera com o tamanho atual do canvas. O overlay de Programação 3D permanece montado após a primeira abertura para manter o rascunho local.

O seletor de modo do editor distingue Editor visual, Programação 3D e Visualização operacional; Simulação, Online e Histórico são modos de dados separados. Etiquetas usam preferência local da interface (Ocultas, Somente seleção, Compactas, Operacionais ou Completas). Diagnósticos detalhados são opcionais; a barra inferior contém apenas estado resumido.
