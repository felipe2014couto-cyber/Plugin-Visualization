# Roadmap

1. **Fundação:** Three.js nativo, editor inicial, seis equipamentos, JSON, bindings e linha simulada.
2. **Integração base (em desenvolvimento):** adaptador PI atual/histórico reutiliza serviços existentes, pesquisa, modos, normalização, bindings declarativos e polling central. Diagnósticos de seleção e teste da fonte estão mais claros; a causa do ambiente local e as consultas reais continuam pendentes de validação autorizada (ver `PI_DIAGNOSTICO.md`).
3. **Biblioteca industrial (implementação entregue; homologação final pendente):** registro modular com 30 tipos, quatro exemplos, pesquisa/categorias/favoritos, presets de materiais, inspetor, conexões e bindings PI. Cache referenciado, perfis gráficos e diagnóstico estão implementados; a comparação pareada de desempenho segue pendente por bibliotecas de sistema ausentes no Chromium. A evidência visual entregue pelo usuário mostra o cenário demonstrativo ativo no Grafana, mas não homologa consultas PI reais nem GPU física. A Fase 3 tem implementação e verificações automatizadas; não está integralmente homologada.
4. **Editor avançado:** **4A implementada nesta revisão:** seleção múltipla individual/hierárquica, grupos lógicos sem alterar coordenadas mundiais, camadas com visibilidade/bloqueio, painel lateral ajustável, duplicação múltipla com IDs novos e remapeamento de conexões internas, undo/redo limitado e atalhos. Schema 3 migra documentos v1/v2. Testes unitários cobrem histórico, hierarquia, camadas, ciclo, bloqueio e duplicação. Drag and drop, snap, alinhamento/distribuição, clipboard, seleção por retângulo e homologação da UI ficam para 4B. Tubulações, pontos de vista e ambiente persistente ficam para 4C.
5. **Programação 3D:** extensões com isolamento revisado e API controlada.
6. **Modelos externos:** GLTF/GLB após revisão de validação, direitos e custo de carregamento.
7. **Histórico:** replay temporal e investigação de eventos.
8. **Publicação:** integração com mecanismos de dashboards/permissões existentes.
9. **Homologação:** segurança, estabilidade, compatibilidade, performance e aprovação industrial. Inclui validar formatos digitais/qualidade do datasource real, pesquisa e tendências em versões Grafana de suporte, e sobreposição de etiquetas 3D.

Requisitos ainda pendentes incluem validação de bindings com PI real, benchmark pareado, GPU física, drag and drop, ferramentas 4B/4C e homologação visual da revisão 4A em Grafana. O cenário demonstrativo não é dimensionalmente fiel a uma instalação real. Não declarar homologação integral da Fase 3 ou 4A até fechar essas validações.
