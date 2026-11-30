# Roadmap

1. **Fundação:** Three.js nativo, editor inicial, seis equipamentos, JSON, bindings e linha simulada.
2. **Integração base (em desenvolvimento):** adaptador PI atual/histórico reutiliza serviços existentes, pesquisa, modos, normalização, bindings declarativos e polling central. Ainda requer homologação em Grafana/datasource de desenvolvimento autorizado.
3. **Biblioteca industrial (parcialmente entregue):** registro modular, 24 tipos novos (30 no total), geometrias procedurais, busca/categorias/favoritos, propriedades e quatro exemplos locais. Snap, ligações persistentes, todo catálogo planejado e benchmark de carga seguem pendentes.
4. **Editor avançado:** grupos, alinhamento, undo/redo, clipboard, atalhos e seleção múltipla.
5. **Programação 3D:** extensões com isolamento revisado e API controlada.
6. **Modelos externos:** GLTF/GLB após revisão de validação, direitos e custo de carregamento.
7. **Histórico:** replay temporal e investigação de eventos.
8. **Publicação:** integração com mecanismos de dashboards/permissões existentes.
9. **Homologação:** segurança, estabilidade, compatibilidade, performance e aprovação industrial. Inclui validar formatos digitais/qualidade do datasource real, pesquisa e tendências em versões Grafana de suporte, e sobreposição de etiquetas 3D.

Requisitos avançados ainda pendentes incluem painel operacional dedicado com tendência, regras configuráveis de estado completas, conversão de unidades assistida, integração ao seletor temporal global, cancelamento de rede real, Retry-After originado no datasource, deduplicação/limites validados em carga e homologação com fontes PI reais. Grafana 9.3.16 e GPU física também não foram homologados nesta fase. O benchmark de 25 a 500 objetos não foi medido. Snap e conexões automáticas estão na Fase 4. A demonstração não é dimensionalmente fiel a uma instalação real.
