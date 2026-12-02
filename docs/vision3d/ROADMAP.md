# Roadmap

1. **Fundação:** Three.js nativo, editor inicial, seis equipamentos, JSON, bindings e linha simulada.
2. **Integração base (em desenvolvimento):** adaptador PI atual/histórico reutiliza serviços existentes, pesquisa, modos, normalização, bindings declarativos e polling central. Ainda requer homologação em Grafana/datasource de desenvolvimento autorizado.
3. **Biblioteca industrial (funcionalidades locais entregues; homologação pendente):** registro modular com 30 tipos, geometrias, pesquisa/categorias/favoritos, miniaturas, inspetor de propriedades, presets de material, bindings configuráveis, animações locais e quatro exemplos. Portas e ligações podem ser criadas/editadas/removidas, são validadas e persistidas em JSON; não há propagação física automática. Faltam homologação autenticada no Grafana, datasource PI real, benchmark 25–500 e compatibilidade testada no Grafana 9.3.16.
4. **Editor avançado:** snap/alinhamento automático, roteamento de conexões, grupos, undo/redo, clipboard, atalhos e seleção múltipla. Nenhuma dessas ferramentas é necessária para as ligações visuais básicas já disponíveis.
5. **Programação 3D:** extensões com isolamento revisado e API controlada.
6. **Modelos externos:** GLTF/GLB após revisão de validação, direitos e custo de carregamento.
7. **Histórico:** replay temporal e investigação de eventos.
8. **Publicação:** integração com mecanismos de dashboards/permissões existentes.
9. **Homologação:** segurança, estabilidade, compatibilidade, performance e aprovação industrial. Inclui validar formatos digitais/qualidade do datasource real, pesquisa e tendências em versões Grafana de suporte, e sobreposição de etiquetas 3D.

Requisitos ainda pendentes incluem painel operacional dedicado com tendência, regras configuráveis de estado completas, conversão de unidades assistida, integração ao seletor temporal global, cancelamento de rede real, Retry-After originado no datasource, deduplicação/limites validados em carga e homologação com fontes PI reais. Grafana 9.3.16, GPU física, qualidade/timestamps/unidades reais e benchmark de 25 a 500 objetos ainda não foram homologados. A demonstração não é dimensionalmente fiel a uma instalação real. A Fase 3 não deve ser declarada integralmente homologada até fechar esses itens ou registrar formalmente a impossibilidade de acesso.
