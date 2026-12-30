# Visão 3D em dashboards Grafana

## Confirmação de abertura automática no Grafana real

Em conversa de 30/12/2026, a usuária confirmou que a abertura automática voltou a funcionar para dashboards 2D e 3D na instância real do Grafana. Essa é uma confirmação manual da usuária e não um teste E2E executado nesta sessão. Os testes automatizados do repositório e validações em harness devem ser relatados separadamente e não substituem essa evidência operacional. A Fase 5C não altera o roteador nem o mecanismo de persistência por causa dessa confirmação.

Os dashboards salvos pelo Aperam Visualization, 2D e 3D, usam o roteador SPA global do Grafana. Ao abrir `/d/<uid>`, ele lê o dashboard pela API autenticada do próprio Grafana e encaminha somente registros com a tag `pims-vision` e `pimsVision` para `/a/pims-vision-app?dashboardUid=<uid>`. Quando `pimsVision.vision3dProject` existe, acrescenta `module=vision3d`. Se o dashboard contém um painel `pims-display-preview-panel` publicado explicitamente com `operational3d.dashboardUid` igual ao UID, o roteador deixa o Grafana renderizá-lo nativamente. A origem da cena no app é sempre o JSON retornado pelo servidor; a tela de carregamento impede exibir uma cena de demonstração antes da leitura. `meta.canEdit` controla a edição e o cache local nunca concede escrita.

O roteador é um arquivo de integração do Grafana, separado do bundle do plugin. Uma instalação ou atualização dos plugins não o instala automaticamente. Faça a instalação administrativa uma vez no host Grafana, com backup do `index.html` e do script anterior:

```bash
cd /home/ana/Projetos/Plugin-Visualization/Plugin-Visualization
sudo bash scripts/dev/install-dashboard-route.sh
```

O instalador mantém o roteador atual e inclui a referência no `index.html` apenas se ainda não existir. Ele não muda autenticação, CSP ou configuração de HTML sanitizado. Não exige restart; navegações completas posteriores carregam o arquivo. O diretório de backup padrão é `/var/backups/pims-vision-dashboard-route`. Para Grafana instalado em outro prefixo, passe as variáveis por `sudo env`, por exemplo `sudo env GRAFANA_PUBLIC_DIR=/caminho/public GRAFANA_INDEX_HTML=/caminho/public/views/index.html bash scripts/dev/install-dashboard-route.sh`.

O comando imprime o identificador do backup. Para restaurar os dois arquivos desse backup:

```bash
sudo bash scripts/dev/install-dashboard-route.sh --rollback /var/backups/pims-vision-dashboard-route/ID-IMPRESSO
```

O painel Text ainda é salvo como fallback do dashboard, com URL compatível com o UID; seu `onload` inline não é o mecanismo de abertura, porque o Grafana sanitiza HTML de painel por padrão. O roteador não depende desse handler nem de `disable_sanitize_html`.

O painel independente `pims-display-preview-panel` e `OperationalSceneViewer` continuam disponíveis para publicação operacional explícita. O botão **Publicar painel operacional 3D** baixa o JSON original e troca o redirect Text pelo renderer nativo. O painel nativo lê `options.operational3d.project` persistido, usa `SceneEngine` e não depende de `localStorage`. Um dashboard publicado nativamente permanece nativo quando seu projeto é salvo pelo app.

Dashboards 2D são encaminhados sem `module=vision3d`. Projetos com conteúdo 2D associado continuam guardando o documento completo em `pimsVision`; abrir um projeto 3D seleciona o módulo 3D e preserva os elementos 2D no documento.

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
