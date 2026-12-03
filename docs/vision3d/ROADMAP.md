# Roadmap

1. **Fundação:** Three.js nativo, editor inicial, seis equipamentos, JSON, bindings e linha simulada.
2. **Integração base (em desenvolvimento):** adaptador PI atual/histórico reutiliza serviços existentes, pesquisa, modos, normalização, bindings declarativos e polling central. Diagnósticos de seleção e teste da fonte estão mais claros; a causa do ambiente local e as consultas reais continuam pendentes de validação autorizada (ver `PI_DIAGNOSTICO.md`).
3. **Biblioteca industrial (implementação entregue; homologação final pendente):** registro modular com 30 tipos, quatro exemplos, pesquisa/categorias/favoritos, presets de materiais, inspetor, conexões e bindings PI. Cache referenciado, perfis gráficos, diagnóstico e benchmarks comparativos foram executados em SwiftShader; eles não demonstram desempenho em GPU física nem ganho universal de FPS. A evidência visual entregue pelo usuário mostra o cenário demonstrativo no Grafana; não homologa consultas PI reais nem GPU física.
4. **Editor avançado:** 4A mantém seleção múltipla, grupos, camadas, bloqueios, undo/redo e duplicação. 4B acrescentou prévia de inserção, snap, clipboard, alinhamento e duplicação em sequência. A 4C acrescenta pivôs e prévia de transformações múltiplas, snap de portas em movimento, planos de trabalho, AABB de sobreposição, trajetos persistentes de tubulação, vistas/câmeras, ambiente e modo visualização (schema v4). Limites atuais e itens ainda pendentes estão em `CONSTRUCTION.md`, `PIPING.md`, `CAMERAS.md` e `WORKPLANES.md`.
5. **Programação 3D (Fase 5A parcial):** painel Monaco com abas HTML/CSS/JavaScript e limites de tamanho. Execução, API, persistência e prévia estão desativadas/pendentes até homologar o isolamento em Chromium. Ver `PROGRAMMING.md` e `PROGRAMMING_SECURITY.md`.
6. **Modelos externos:** GLTF/GLB após revisão de validação, direitos e custo de carregamento.
7. **Histórico:** replay temporal e investigação de eventos.
8. **Publicação:** integração com mecanismos de dashboards/permissões existentes.
9. **Homologação:** segurança, estabilidade, compatibilidade, performance e aprovação industrial. Inclui validar formatos digitais/qualidade do datasource real, pesquisa e tendências em versões Grafana de suporte, e sobreposição de etiquetas 3D.

Pendências: validação autorizada de bindings PI reais, medição em host ocioso/GPU física e homologação visual integrada no Grafana autenticado. O cenário demonstrativo não é dimensionalmente fiel a uma instalação real. A execução segura de programação 3D permanece bloqueada até homologação do sandbox.
