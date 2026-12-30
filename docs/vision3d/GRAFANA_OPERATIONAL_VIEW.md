# Visão operacional 3D em dashboards Grafana

Dashboards salvos com `vision3dProject` recebem o painel `pims-display-preview-panel`, em modo somente leitura. O painel valida e desserializa o projeto salvo no documento do dashboard e reutiliza `SceneEngine` para renderizar equipamentos, modelos declarativos, materiais, ambiente, tubulações e conexões. A cena ativa salva abre primeiro; o seletor troca cenas sem gravar alterações no servidor. A câmera inicial vem da cena, e os pontos de vista salvos podem ser selecionados no painel.

Documentos 2D continuam usando o fluxo de redirecionamento já existente. Em documentos que contêm elementos 2D e um projeto 3D, o dashboard nativo abre o projeto 3D; o documento completo, inclusive os elementos 2D, permanece em `pimsVision` e fica disponível ao abrir o dashboard no app Aperam Visualization. Nenhuma migração automática é feita.

O botão **Abrir no Aperam Visualization** inclui o UID do dashboard e o módulo `vision3d`. O app carrega o documento e as cenas do servidor. Quando a API do Grafana informa `meta.canEdit: false`, o app mostra a visualização operacional e desabilita salvar, salvar como e compartilhar. A própria visualização nativa não oferece ferramentas de edição.

Os bindings seguem os leitores existentes de PI, somente leitura. Em modo Histórico, o intervalo do Grafana é reduzido ao instante central para obter uma amostra representativa; a reprodução temporal de toda a faixa continua dependendo da Fase 7. Uma indisponibilidade da fonte é mostrada como diagnóstico, sem substituir os dados por valores fictícios. Dados demonstrativos só são produzidos se a cena salva estiver explicitamente em Simulação.

O conteúdo `programming.javascript` permanece inerte. Só descrições declarativas validadas e animações já suportadas pelo motor são renderizadas. A CSP, os limites do QuickJS e os caminhos de acesso a PI não são alterados. Compartilhamento público de projetos 3D permanece indisponível até a Fase 8.

O teste unitário/harness cobre seleção, troca de cena, ponto de vista, projeto inválido, permissões do app e persistência do painel nativo. A homologação ponta a ponta em Grafana autenticado requer acesso a uma sessão autorizada e a um navegador Chromium disponível; esses testes não são inferidos pelos testes de harness.
