# Visão operacional 3D em dashboards Grafana

Dashboards salvos com `vision3dProject` recebem o painel `pims-display-preview-panel`, em modo somente leitura. O painel valida e desserializa o projeto salvo no documento do dashboard e reutiliza `SceneEngine` para renderizar equipamentos, modelos declarativos, materiais, ambiente, tubulações e conexões. A cena ativa salva abre primeiro; o seletor troca cenas sem gravar alterações no servidor. A câmera inicial vem da cena, e os pontos de vista salvos podem ser selecionados no painel.

Documentos 2D continuam usando o fluxo de redirecionamento já existente. Em documentos que contêm elementos 2D e um projeto 3D, o dashboard nativo abre o projeto 3D; o documento completo, inclusive os elementos 2D, permanece em `pimsVision` e fica disponível ao abrir o dashboard no app Aperam Visualization. Nenhuma migração automática é feita.

Para atualizar um dashboard 3D antigo que ainda possui painel Text, abra o link **Abrir no Aperam Visualization** existente, confirme que o projeto carregou e escolha **Atualizar painel 3D legado**. O app baixa o JSON original completo antes do POST, confere a tag `pims-vision`, valida o projeto, confirma `canEdit` e compara a versão. A ação substitui apenas o painel Text correspondente ao UID. Mantém UID, título, pasta, tags, links, annotations, intervalo temporal, outros painéis e todo o `pimsVision`. Se outro painel ocupar a área de 24 linhas da cena, a ação para para não sobrepor o layout. Para um dashboard sem painel Text legado, **Salvar** atualiza ou acrescenta o painel 3D preservando os demais campos e painéis.

## Migração administrativa individual

Quando não for possível abrir o app com sessão autenticada, use `scripts/dev/migrate-legacy-3d-dashboard.ts` com um token Grafana autorizado. O utilitário não aceita senha, o token só vem de `GRAFANA_API_TOKEN` e não aparece na saída. Sem `--apply` ou `--rollback`, ele executa somente o dry-run. O dry-run consulta o dashboard e suas permissões, valida todas as cenas e componentes com o mesmo validador do app e informa a versão, pasta, painel Text e colisões de layout.

```bash
cd /home/ana/Projetos/Plugin-Visualization/Plugin-Visualization
read -rsp 'Token de API Grafana: ' GRAFANA_API_TOKEN; printf '\n'; export GRAFANA_API_TOKEN

# Somente leitura; execute primeiro e confira UID, projeto e versão.
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts --uid Visualization3dqq --dry-run

# Aplicação individual; escolha um caminho que ainda não exista.
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts \
  --uid Visualization3dqq --apply --confirm-uid Visualization3dqq \
  --backup /home/ana/Backups/Visualization3dqq-before-migration.json
unset GRAFANA_API_TOKEN
```

A aplicação grava o backup integral com modo `0600` antes do POST, mantém UID, pasta, campos do dashboard, painéis restantes e ACL, envia a versão lida e depois faz GET do UID para comparar tipo do painel, projeto, painéis não migrados, pasta e permissões. O terminal pede novamente o UID para confirmar. Se a API negar acesso, pare e use uma sessão/conta de serviço com permissão de leitura, escrita no dashboard e leitura de permissões; não desative a autenticação.

Para rollback, primeiro execute o dry-run no dashboard atual e anote a versão. Use o JSON original do primeiro backup, mais um novo arquivo para salvar o estado atual antes de restaurar:

```bash
node -r ts-node/register scripts/dev/migrate-legacy-3d-dashboard.ts \
  --uid Visualization3dqq --rollback /home/ana/Backups/Visualization3dqq-before-migration.json \
  --expected-version VERSAO_ATUAL --confirm-uid Visualization3dqq \
  --backup /home/ana/Backups/Visualization3dqq-before-rollback.json
```

O rollback só aceita o mesmo UID, exige que a versão continue igual à observada, que o estado atual contenha o painel operacional e que o backup contenha o Text legado. Depois da gravação, compara novamente os painéis, documento, pasta e permissões via API. Não migra outros UIDs.

O botão **Abrir no Aperam Visualization** inclui o UID do dashboard e o módulo `vision3d`. O app carrega o documento e as cenas do servidor. Quando a API do Grafana informa `meta.canEdit: false`, o app mostra a visualização operacional e desabilita salvar, salvar como e compartilhar. A própria visualização nativa não oferece ferramentas de edição.

Os bindings seguem os leitores existentes de PI, somente leitura. Em modo Histórico, o intervalo do Grafana é reduzido ao instante central para obter uma amostra representativa; a reprodução temporal de toda a faixa continua dependendo da Fase 7. Uma indisponibilidade da fonte é mostrada como diagnóstico, sem substituir os dados por valores fictícios. Dados demonstrativos só são produzidos se a cena salva estiver explicitamente em Simulação.

O renderer operacional recebe `options.operational3d.project` persistido no painel nativo. Não carrega a cena do `localStorage`; esse armazenamento é usado apenas para preferências do editor e rascunhos locais.

O conteúdo `programming.javascript` permanece inerte. Só descrições declarativas validadas e animações já suportadas pelo motor são renderizadas. A CSP, os limites do QuickJS e os caminhos de acesso a PI não são alterados. Compartilhamento público de projetos 3D permanece indisponível até a Fase 8.

O teste unitário/harness cobre seleção, troca de cena, ponto de vista, projeto inválido, permissões do app e persistência do painel nativo. A homologação ponta a ponta em Grafana autenticado requer acesso a uma sessão autorizada e a um navegador Chromium disponível; esses testes não são inferidos pelos testes de harness.
