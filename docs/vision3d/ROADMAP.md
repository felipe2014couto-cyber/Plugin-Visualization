# Roadmap

1. **Fundação:** Three.js nativo, editor inicial, seis equipamentos, JSON, bindings e linha simulada.
2. **Integração base (em desenvolvimento):** adaptador PI atual/histórico reutiliza serviços existentes, pesquisa, modos, normalização, bindings declarativos e polling central. Diagnósticos de seleção e teste da fonte estão mais claros; a causa do ambiente local e as consultas reais continuam pendentes de validação autorizada (ver `PI_DIAGNOSTICO.md`).
3. **Biblioteca industrial (implementação entregue; homologação final pendente):** registro modular com 30 tipos, quatro exemplos, pesquisa/categorias/favoritos, presets de materiais, inspetor, conexões e bindings PI. Cache referenciado, perfis gráficos, diagnóstico e benchmarks comparativos foram executados em SwiftShader; eles não demonstram desempenho em GPU física nem ganho universal de FPS. A evidência visual entregue pelo usuário mostra o cenário demonstrativo no Grafana; não homologa consultas PI reais nem GPU física.
4. **Editor avançado:** 4A mantém seleção múltipla, grupos, camadas, bloqueios, undo/redo e duplicação. 4B acrescentou prévia de inserção, snap, clipboard, alinhamento e duplicação em sequência. A 4C acrescenta pivôs e prévia de transformações múltiplas, snap de portas em movimento, planos de trabalho, AABB de sobreposição, trajetos persistentes de tubulação, vistas/câmeras, ambiente e modo visualização (schema v4). Limites atuais e itens ainda pendentes estão em `CONSTRUCTION.md`, `PIPING.md`, `CAMERAS.md` e `WORKPLANES.md`.
5. **Programação 3D:** Fase 5A concluída com rascunhos inertes, QuickJS/WASM em Worker terminável, API v1 allowlisted e homologação real do runtime/materiales na instância isolada. A Fase 5B está em desenvolvimento; o primeiro incremento de construção procedural e suas pendências estão descritos em `MODELING_API.md`. A Fase 5C começou em incrementos: **5C.1 entregue nesta branch** adiciona propriedades operacionais tipadas por instância, editor de propriedades fixas/simuladas, validação limitada e migração v6→v7. Seguem pendentes 5C.2 (bindings PI apontados a propriedades customizadas e amostras/runtime), 5C.3 (regras/ações declarativas e animações operacionais), 5C.4 (eventos, overlays e estados/limites), 5C.5 (HTML/CSS sanitizados e escopados) e 5C.6 (API QuickJS ampliada, exemplos, painel diagnóstico e homologação operacional). A Fase 5C não está concluída; os incrementos seguintes não devem ser marcados como prontos apenas por existirem campos no schema.
6. **Modelos externos:** GLTF/GLB após revisão de validação, direitos e custo de carregamento.
7. **Histórico:** replay temporal e investigação de eventos.
8. **Publicação:** integração com mecanismos de dashboards/permissões existentes.
9. **Homologação:** segurança, estabilidade, compatibilidade, performance e aprovação industrial. Inclui validar formatos digitais/qualidade do datasource real, pesquisa e tendências em versões Grafana de suporte, e sobreposição de etiquetas 3D.

Pendências: validação autorizada de bindings PI reais, medição em host ocioso/GPU física e homologação visual integrada no Grafana autenticado. O cenário demonstrativo não é dimensionalmente fiel a uma instalação real. A execução segura de programação 3D permanece bloqueada até homologação do sandbox.

## Redesign de navegação e interface (implementação parcial)

Implementado: rail global separado e disponível na Visão 3D; workspaces visitados permanecem montados; renderer, overlays, simulação e polling pausam enquanto o módulo está inativo; modo Programming global não cria documento novo; rascunho 3D fica montado após primeira abertura; abas Biblioteca/Cena/Camadas; seletor de modos; etiquetas menos intrusivas por preferência; barra de status resumida e diagnóstico expandível.

Ainda pendente para concluir o redesign solicitado: menus agrupados em lugar da faixa de comandos atual, ferramentas 3D contextuais e flutuantes completas, divisores arrastáveis com persistência de largura, biblioteca em grade e inspetor contextual mais enxuto, revisão visual responsiva em Chromium e homologação integrada no Grafana. Este estado parcial não representa conclusão desses itens.

### Fase 5A.2 — JavaScript controlado

Rascunho persistente inerte no schema v5, modo JavaScript separado da DSL, Worker QuickJS/WASM terminável e API visual allowlisted foram homologados em Chromium/Grafana isolado, incluindo loop infinito, watchdog, execução e restauração de recursos. A integração de HTML/CSS e PI continua fora de escopo até a Fase 5C.

### Fase 5B — construção procedural (em desenvolvimento)

Incrementos existentes: `model.*` isolado no QuickJS para grupos, materiais, primitivas limitadas, transformações hierárquicas e animações declarativas; prévia transacional e aplicação como objeto editável; cache/disposal, cenas múltiplas, hierarquia de modelos e biblioteca de componentes persistidos inicialmente no schema v6 e compatíveis com v7. O projeto agora integra ao documento do dashboard Grafana com Save/Save As, versão concorrente e recuperação local contextual. Subpartes têm edição local e gizmo na hierarquia/canvas; a biblioteca tem miniaturas vetoriais sem renderer WebGL por miniatura; parâmetros declarativos alteram instâncias isoladas; portas customizadas participam de conexões/tubulações visuais; e animações de grupo são editáveis no inspetor. A validação integrada isolada ainda deve ser feita. Permanecem pendentes nesta fase: pivôs explícitos de subparte, capturas e homologação integrada completa. Ver `MODELING_API.md` e `PERSISTENCE.md`.

### Fase 5C.1 — propriedades operacionais por instância

Implementado: schema v7, tipos número/texto/booleano/cor/enum/vetor/estado, metadados, valor inicial, unidade e limites numéricos, opções de enumeração, editor no inspetor, limite de 32 definições por equipamento, validação na serialização e migração de cenas antigas. Definições são independentes por instância, inclusive para equipamentos do mesmo tipo. Somente valores fixos e simulados são configuráveis nesta fatia. Não há ainda leitura PI dessas propriedades, regra de comportamento, overlay operacional nem execução automática. A confirmação da usuária de que dashboards 2D e 3D abrem automaticamente no Grafana real está registrada em `GRAFANA_OPERATIONAL_VIEW.md`; isso é evidência da usuária, separada dos testes de código/harness.

O plano, os limites de segurança e os critérios de cada próximo incremento da Fase 5C estão em `PHASE_5C.md`.
