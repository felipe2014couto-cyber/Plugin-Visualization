# Visão 3D em dashboards Grafana

Os projetos criados pelo Aperam Visualization usam o mesmo fluxo de abertura dos documentos 2D: um painel Text discreto redireciona para `/a/pims-vision-app?dashboardUid=<uid>&module=vision3d`. O app inicia no módulo Visão 3D, aguarda a leitura do dashboard por UID e só então monta o editor com o projeto e a cena ativa do servidor. A tela de carregamento impede exibir a cena de demonstração durante essa leitura. O `meta.canEdit` do Grafana controla edição; cache local nunca concede escrita.

O painel independente `pims-display-preview-panel` e `OperationalSceneViewer` continuam disponíveis para publicação operacional explícita. O botão **Publicar painel operacional 3D** baixa o JSON original e troca o redirect Text pelo renderer nativo. O painel nativo lê `options.operational3d.project` persistido, usa `SceneEngine` e não depende de `localStorage`. Um dashboard publicado nativamente permanece nativo quando seu projeto é salvo pelo app.

Dashboards 2D continuam com o redirect tradicional sem `module=vision3d`. Projetos com conteúdo 2D associado continuam guardando o documento completo em `pimsVision`; abrir o projeto 3D no app seleciona o módulo 3D e preserva os elementos 2D no documento.

## Migração administrativa individual

Para converter um dashboard salvo anteriormente com painel nativo de volta ao fluxo padrão do app, use `scripts/dev/migrate-legacy-3d-dashboard.ts` com um token Grafana autorizado. O utilitário não aceita senha, o token só vem de `GRAFANA_API_TOKEN` e não aparece na saída. Sem `--apply` ou `--rollback`, ele executa somente o dry-run. O dry-run consulta o dashboard e suas permissões, valida todas as cenas e componentes com o mesmo validador do app e informa a versão, pasta e tipo de painel.

```bash
cd /home/ana/Projetos/Plugin-Visualization/Plugin-Visualization
read -rsp 'Token de API Grafana: ' GRAFANA_API_TOKEN; printf '\n'; export GRAFANA_API_TOKEN

# Somente leitura; execute primeiro para confirmar que Visualization3dqq está nativo.
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts --uid Visualization3d --dry-run
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts --uid Visualization3dqq --dry-run

# Cada chamada afeta somente o UID indicado; use dois arquivos de backup novos.
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts \
  --uid Visualization3d --apply --to-app --confirm-uid Visualization3d \
  --backup /home/ana/Backups/Visualization3d-before-migration.json
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts \
  --uid Visualization3dqq --apply --to-app --confirm-uid Visualization3dqq \
  --backup /home/ana/Backups/Visualization3dqq-before-migration.json
unset GRAFANA_API_TOKEN
```

A aplicação grava o backup integral com modo `0600` antes do POST, mantém UID, pasta, campos do dashboard, projeto, painéis restantes e ACL, envia a versão lida e depois faz GET do UID para confirmar o painel Text com `dashboardUid` e `module=vision3d`. O terminal pede novamente o UID para confirmar. Se a API negar acesso, pare e use uma conta de serviço com permissão de leitura, escrita no dashboard e leitura de permissões; não desative a autenticação.

Para rollback, primeiro execute o dry-run no dashboard atual e anote a versão. Use o JSON original do primeiro backup, mais um novo arquivo para salvar o estado atual antes de restaurar:

```bash
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts \
  --uid Visualization3dqq --rollback /home/ana/Backups/Visualization3dqq-before-migration.json \
  --expected-version VERSAO_ATUAL --confirm-uid Visualization3dqq \
  --backup /home/ana/Backups/Visualization3dqq-before-rollback.json
```

O rollback só aceita o mesmo UID, exige que a versão continue igual à observada e que o backup/estado atual sejam lados opostos de uma migração app/nativo. Depois da gravação, compara novamente os painéis, documento, pasta e permissões via API. Não migra outros UIDs.

O app inicia o módulo diretamente pelo parâmetro `module=vision3d`; o GET de `/api/dashboards/uid/<uid>` restaura o projeto persistido, todas as cenas, componentes, materiais, animações e câmera. Quando o Grafana informa `meta.canEdit: false`, o app mostra o viewer em modo somente leitura e desabilita salvar e salvar como.

Os bindings seguem os leitores existentes de PI, somente leitura. Em modo Histórico, o intervalo do Grafana é reduzido ao instante central para obter uma amostra representativa; a reprodução temporal de toda a faixa continua dependendo da Fase 7. Uma indisponibilidade da fonte é mostrada como diagnóstico, sem substituir os dados por valores fictícios. Dados demonstrativos só são produzidos se a cena salva estiver explicitamente em Simulação.

O renderer operacional nativo recebe `options.operational3d.project` persistido no painel. O fluxo do app lê `dashboard.pimsVision.vision3dProject` pelo UID. Nenhum dos dois carrega a cena operacional de `localStorage`; esse armazenamento serve às preferências do editor e aos rascunhos locais.

O conteúdo `programming.javascript` permanece inerte. Só descrições declarativas validadas e animações já suportadas pelo motor são renderizadas. A CSP, os limites do QuickJS e os caminhos de acesso a PI não são alterados. Compartilhamento público de projetos 3D permanece indisponível até a Fase 8.

O teste unitário/harness cobre seleção, troca de cena, ponto de vista, projeto inválido, permissões do app e persistência do painel nativo. A homologação ponta a ponta em Grafana autenticado requer acesso a uma sessão autorizada e a um navegador Chromium disponível; esses testes não são inferidos pelos testes de harness.
