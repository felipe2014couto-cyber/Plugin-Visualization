# Arquitetura

## Construção por código — Fase 5B incremental

O modo Construir cena usa o Worker QuickJS/WASM terminável e recebe um snapshot vazio; a API `model.*` produz somente descritores declarativos. `CustomModel.ts` valida IDs, pais, hierarquia, geometrias, materiais, animações e orçamento cumulativo antes de qualquer chamada ao Three.js. `Programming3DPanel` solicita uma prévia temporária ao `SceneEngine`; somente após confirmação cria um objeto `customModel` no documento. `SceneSerializer` persiste a descrição inerte e as propriedades operacionais de cada instância no schema v7, migrando documentos v1 a v6.

`EquipmentFactory` converte descritores aprovados em hierarquias Three.js, usando `SharedResourceCache`; `ResourceManager` libera referências temporárias quando a prévia é descartada, aplicada ou o motor desmonta. Animações declarativas são atualizadas pelo SceneEngine, não pelo Worker. O objeto aplicado pode ser selecionado e transformado no editor visual. A árvore permite selecionar subpartes e o inspetor edita nome, estado, transformações locais, dimensões suportadas, propriedades do material e animações de grupo. O gizmo pode se anexar ao nó escolhido e preserva sua coordenada local. Parâmetros limitados vinculam valores às propriedades geométricas e portas vinculadas a nós acompanham seus transforms e participam das conexões/tubulações existentes. API e pendências estão em [MODELING_API.md](MODELING_API.md).

`src/vision3d/` isola o motor gráfico, componentes React, geometria, documento, simulação e bindings. O `Vision3DEditor` é importado com `React.lazy` pela aplicação. Three.js e os controles Orbit/Transform entram somente no chunk da Visão 3D; painéis tradicionais não criam renderer WebGL.

## Fluxo

1. `SceneSerializer` valida importação/exportação contra schema versão 3, migra explicitamente documentos v1 e v2, valida referências de grupos/camadas/portas/conexões e limita a 500 objetos e 5 MB. Cenas antigas recebem a camada padrão `layer-equipment`; grupos começam vazios. IDs, bindings, transformações e conexões são preservados.
2. `SceneEngine` cria um renderer para o elemento host, câmera, luzes, helpers, controles e objetos.
3. `EquipmentFactory` monta equipamentos editáveis individualmente. Geometrias primitivas idênticas e materiais base são compartilhados em cache com contagem de referências. Presets geram variantes imutáveis compartilhadas; materiais que recebem cor/estado/animação mutável são clonados por equipamento antes da alteração. `ResourceManager` libera uma referência por malha e destrói o recurso quando o último dono sai.
4. `MockDataProvider` fornece amostras locais; `GrafanaDataAdapter` reutiliza `getPiPointsCurrentValues` e `getPiTrendsHistoryForRange` de `src/pi/piDataSource.ts`, resolvendo o datasource/permissões no Grafana existente. `DataNormalizer` conserva tipo, qualidade desconhecida e ausência.
5. `DataSubscriptionManager` coordena o polling configurável, evita sobreposição, cancela publicações obsoletas e limpa o timer ao trocar modo/desmontar. O datasource PI agrupa/deduplica as requisições conforme `src/pi/dataQueryPolicy.ts`.
6. `BindingEngine` limita destinos por tipo de equipamento, valida qualidade/idade, transformações numéricas e mapeamento explícito de strings. Overlays HTML persistentes projetam posições a 10 Hz e escondem tags fora do frustum/viewport. O loop gráfico não consulta fontes; atualiza objetos existentes e publica FPS/draw calls uma vez por segundo. Índices locais por nome eliminam as buscas repetidas dos componentes animados; cores e matrizes de animação reutilizam valores temporários.

7. `SceneEditingTools` concentra snap numérico, alinhamento/distribuição usando AABBs mundiais, e cópias transacionais de equipamentos/grupos/conexões. `SceneEngine` mantém uma malha fantasma temporária para drag and drop, faz raycast do cursor ao plano horizontal mundial Y=0, e remove/desfaz a malha antes da inserção confirmada. A seleção retangular projeta o centro da AABB mundial na tela e não faz teste de oclusão. Transformações múltiplas continuam aplicadas às raízes de equipamentos, com pivô central da seleção; grupos são referências lógicas, sem transform node persistente.
7. `SceneEngine` descarta animação quando a aba/documento ou viewport está oculto, respeita o limite FPS do perfil, e expõe métricas sanitizadas. O perfil é preferência de navegador e não é serializado junto à cena. Desmontagem reporta separadamente descarte Three.js, renderer, perda do contexto WebGL e remoção do canvas.

## Compartilhamento e componentes repetidos

Instancing já é usado dentro de equipamentos nos rolos do transportador, aletas de resfriamento, reflexos da chapa e parafusos repetidos. A fábrica preserva a malha/raiz de cada equipamento como unidade de seleção, binding, transformação e exclusão. Não há instancing global de motores/equipamentos independentes, porque isso exigiria uma camada de picking e transformação por instância não implementada. Não há LOD geral: as definições ainda não oferecem malhas alternativas com dimensões funcionais equivalentes; esconder detalhes por distância ainda precisa de validação visual e de seleção.

## Perfis gráficos

`automatic` começa em resolução reduzida e ajusta o pixel ratio em resposta ao FPS medido; `economy`, `balanced` e `high` usam pixel ratio/limites de FPS e sombras definidos em `GRAPHICS_QUALITY_PROFILES`. Antialiasing permanece habilitado na criação do renderer e não é alternado em tempo de execução. A preferência fica no localStorage, independente do documento exportado e dos dados consultados.

O painel de código 3D é carregado sob demanda. Sua aba JavaScript aceita somente a DSL JSON v1 validada em `src/vision3d/programming/ProgrammingRuntime.ts`; o texto não é executado como JavaScript e os comandos allowlisted alteram uma camada visual temporária do `SceneEngine`, disponível somente em Simulação fictícia. A camada não muda o documento nem os bindings; tem precedência visual enquanto ativa e é removida ao parar, navegar, fechar, trocar cena ou editar manualmente. HTML/CSS ficam inertes. Nenhum `eval`, Worker ou iframe de execução participa do runtime 3D. JavaScript arbitrário continua desativado. O parser foi exercitado num harness Chromium 141, sem homologação visual da tela autenticada do Grafana. O editor tradicional `src/programming/` e sua prévia HTML permanecem separados.

## Persistência

O projeto 3D validado vive em `DisplayDocument.vision3dProject`, ao lado dos dados tradicionais do display. O botão global **Salvar** envia o documento inteiro pelo endpoint padrão de dashboards do Grafana (`/api/dashboards/db`); isso preserva o display 2D no mesmo `pimsVision` e usa a versão do dashboard como controle otimista de concorrência. O Grafana continua responsável por permissões e autorização no servidor. Ao carregar, o plugin valida o projeto pelo `SceneProject` e reconstrói somente descritores declarativos; rascunhos de programação permanecem dados inertes.

**Salvar como** cria um novo UID de dashboard e uma cópia JSON profunda com novo `projectId`, preservando IDs e referências internas entre cenas/componentes, sem compartilhar objetos mutáveis com o projeto de origem. Colisões de título na pasta são verificadas antes da gravação. Conflitos 409/412 são apresentados como conflito e não marcam o documento como salvo. Compartilhamento público de dashboards com projeto 3D permanece indisponível porque o painel público atual não renderiza a cena.

O `localStorage` é recuperação auxiliar: a chave contextual inclui organização, usuário e UID (ou rótulo de projeto novo), e o envelope registra versão/fingerprint do servidor. Se o servidor divergir da base do rascunho, a cópia local fica preservada e pode ser exportada ou escolhida explicitamente. A chave legada `pims-vision-3d-scene-v1` é lida sem remoção automática; dados malformados não substituem o projeto do servidor. Limite/indisponibilidade de armazenamento é reportado na interface. A recuperação legada deve ser revisada pelo usuário antes de substituir um projeto salvo.

## Dados

`DataSample` mantém valor original, tipo, unidade, timestamp, timestamp de consulta, qualidade, estado, origem e diagnóstico. Online e Histórico reutilizam a infraestrutura PI existente em modo somente leitura. O projeto não possui endpoint de amostra de datasource Grafana genérico separado; a pesquisa PI existente usa o datasource PI configurado.

Ligações são metadados da cena e linhas visuais entre portas projetadas. Não alimentam o `DataSubscriptionManager` nem simulam continuidade hidráulica/mecânica; apenas bindings explícitos alteram atributos de um equipamento.
# Biblioteca industrial (Fase 3)

`equipment/EquipmentRegistry.ts` centraliza os 30 tipos, categorias, limites configuráveis, propriedades vinculáveis, animações e portas. O inspetor e a pesquisa da biblioteca são gerados a partir deste registro. `MaterialLibrary.ts` fornece presets de acabamento independentes da cor base. `EquipmentFactory.ts` cria geometrias procedurais em famílias reutilizadas, e o `SceneEngine` atualiza os atributos vinculados sem consultas de dados no frame gráfico. Materiais e geometrias permanecem próprios de cada equipamento para permitir descarte isolado.

As propriedades de equipamento são campos declarativos de `SceneBindingProperty` e são checadas pelo BindingEngine e serializer. Schema 3 adiciona `groupId`, `layerId` e `locked` aos equipamentos, além de arrays `groups` e `layers`. Grupos armazenam hierarquia e estado de visibilidade/bloqueio; as transformações dos equipamentos permanecem em coordenadas mundiais, inclusive ao agrupar/desagrupar. Nenhuma expressão executável ou referência a objetos internos do Three.js é aceita pelo documento.

`SceneHistory` armazena snapshots JSON limitados por 30 entradas e 20 MB, e exclui estado de renderer e amostras PI. O motor mantém seleção múltipla com pivô temporário; o pivô não é persistido. Mudanças de gizmo são capturadas no fim do gesto, enquanto as atualizações de polling não entram no histórico.
# Construção e navegação (schema v4)

As rotas são entidades persistidas separadas de objetos/equipamentos e conexões. `SceneEngine` mantém malhas de rota e prévia temporária; alterações são aplicadas por rota e descarte próprio. Planos, ambiente e vistas nomeadas são portáveis no documento. Preferência de perfil gráfico permanece local; perfis podem desativar sombras sem modificar a propriedade da cena. Escopo e limitações estão em `PIPING.md`, `CAMERAS.md`, `WORKPLANES.md` e `VIEW_MODE.md`.

## Navegação global e ciclo de vida do editor

A navegação dos módulos do Visualization é renderizada em `App.tsx` como um rail próprio, irmão do painel tradicional de assets. O painel de assets pode ficar oculto na Visão 3D, mas o rail global continua montado e navegável. Os workspaces previamente carregados permanecem montados durante trocas de módulo, preservando seus estados React.

`Vision3DEditor` recebe `active`. Ao ficar inativo, interrompe sua assinatura de dados, timer de simulação, atualizações de overlays e render loop Three.js. A cena e o contexto WebGL permanecem vivos. Ao reativar, o motor recalcula o tamanho do viewport. O editor de código 3D é carregado sob demanda na primeira abertura e depois fica oculto sem desmontar seu rascunho. O botão Programming global apenas navega; criar documento continua sendo ação explícita no próprio módulo.

O rail usa o identificador `Módulos Aperam Visualization` e os `data-testid` existentes para os módulos. Em modo apresentação/kiosk, o rail é ocultado deliberadamente.

## Programação 3D controlada

`SceneDocument.programming` guarda HTML, CSS, JavaScript, JSON declarativo, modo e versão da API como dados inertes. Schema v5 migra versões anteriores sem autorizar execução. O painel é dono do lifecycle do Worker e do timeout; QuickJS release sync em WASM recebe somente um snapshot de objetos e a ponte `scene` de métodos explícitos. A ponte acumula comandos transitórios, e o host valida a mensagem pelo parser declarativo antes de encaminhá-la ao `SceneEngine`. O motor mantém a restauração de overrides e os valores mais recentes dos bindings. Não há polling adicional nem acesso do código ao datasource PI.
