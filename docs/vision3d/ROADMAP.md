# Roadmap

1. **Fundação:** Three.js nativo, editor inicial, seis equipamentos, JSON, bindings e linha simulada.
2. **Integração base (em desenvolvimento):** adaptador PI atual/histórico reutiliza serviços existentes, pesquisa, modos, normalização, bindings declarativos e polling central. Diagnósticos de seleção e teste da fonte estão mais claros; a causa do ambiente local e as consultas reais continuam pendentes de validação autorizada (ver `PI_DIAGNOSTICO.md`).
3. **Biblioteca industrial (implementação entregue; homologação final pendente):** registro modular com 30 tipos, quatro exemplos, pesquisa/categorias/favoritos, presets de materiais, inspetor, conexões e bindings PI. Cache referenciado, perfis gráficos, diagnóstico e benchmarks comparativos foram executados em SwiftShader; eles não demonstram desempenho em GPU física nem ganho universal de FPS. A evidência visual entregue pelo usuário mostra o cenário demonstrativo no Grafana; não homologa consultas PI reais nem GPU física.
4. **Editor avançado:** 4A mantém seleção múltipla, grupos, camadas, bloqueios, undo/redo e duplicação. 4B acrescentou prévia de inserção, snap, clipboard, alinhamento e duplicação em sequência. A 4C acrescenta pivôs e prévia de transformações múltiplas, snap de portas em movimento, planos de trabalho, AABB de sobreposição, trajetos persistentes de tubulação, vistas/câmeras, ambiente e modo visualização (schema v4). Limites atuais e itens ainda pendentes estão em `CONSTRUCTION.md`, `PIPING.md`, `CAMERAS.md` e `WORKPLANES.md`.
5. **Programação 3D (Fase 5A — fundação declarativa):** Monaco, rascunho em memória e DSL JSON v1 com validação allowlist, alterações temporárias, animações limitadas, exemplos editáveis e testes unitários. HTML/CSS permanecem inertes; JavaScript arbitrário, PI, persistência e overlays não estão habilitados. O parser foi testado em Chromium 141 num harness `about:blank`; a tela autenticada do Grafana não foi homologada. Ver `PROGRAMMING.md`, `PROGRAMMING_API.md` e `PROGRAMMING_SECURITY.md`.
6. **Modelos externos:** GLTF/GLB após revisão de validação, direitos e custo de carregamento.
7. **Histórico:** replay temporal e investigação de eventos.
8. **Publicação:** integração com mecanismos de dashboards/permissões existentes.
9. **Homologação:** segurança, estabilidade, compatibilidade, performance e aprovação industrial. Inclui validar formatos digitais/qualidade do datasource real, pesquisa e tendências em versões Grafana de suporte, e sobreposição de etiquetas 3D.

Pendências: validação autorizada de bindings PI reais, medição em host ocioso/GPU física e homologação visual integrada no Grafana autenticado. O cenário demonstrativo não é dimensionalmente fiel a uma instalação real. A execução segura de programação 3D permanece bloqueada até homologação do sandbox.

## Redesign de navegação e interface (implementação parcial)

Implementado: rail global separado e disponível na Visão 3D; workspaces visitados permanecem montados; renderer, overlays, simulação e polling pausam enquanto o módulo está inativo; modo Programming global não cria documento novo; rascunho 3D fica montado após primeira abertura; abas Biblioteca/Cena/Camadas; seletor de modos; etiquetas menos intrusivas por preferência; barra de status resumida e diagnóstico expandível.

Ainda pendente para concluir o redesign solicitado: menus agrupados em lugar da faixa de comandos atual, ferramentas 3D contextuais e flutuantes completas, divisores arrastáveis com persistência de largura, biblioteca em grade e inspetor contextual mais enxuto, revisão visual responsiva em Chromium e homologação integrada no Grafana. Este estado parcial não representa conclusão desses itens.

### Fase 5A.2 — base de JavaScript controlado

Implementados rascunho persistente schema v5, modo JavaScript separado da DSL, worker QuickJS/WASM terminável, API visual allowlisted e exemplos inertes. Esta etapa não inicia criação de equipamentos por código (5B) nem overlays HTML/CSS/PI (5C). A homologação do executor requer Chromium real para loop infinito, watchdog, recursos, API e ausência de acesso ao host; não marcar segurança como aprovada sem essa evidência.

### Fase 5A.2 — código controlado

JavaScript controlado com QuickJS/WASM release sync em Worker terminável, API v1 allowlisted, modos JavaScript/JSON separados e persistência inerte no schema v5. Testes unitários, migração e harness Chromium do Worker/loop infinito executados. A homologação em sessão Grafana autenticada/CSP permanece pendente; 5B e overlays HTML/CSS de 5C não iniciados.
