# Ambiente de desenvolvimento

## Requisitos do projeto

- Node.js 20 ou superior; `.nvmrc` fixa a linha 20.
- npm 10.2.4, conforme `packageManager` no `package.json`.
- Go 1.21 ou superior, conforme `go.mod`.
- Git, Python 3 e `curl` para os scripts locais.
- Grafana local para smoke tests. O manifesto declara Grafana 9.3.16 ou superior.
- WebGL disponível no navegador para validar a cena 3D.

O desenvolvimento auditado em 2 de dezembro de 2026 usa Ubuntu 26.04 LTS, x86_64, 8 núcleos, aproximadamente 9 GiB de RAM e uma GPU VMware SVGA. A instalação do Grafana é nativa, versão 12.4.16, e o health endpoint local responde em `http://127.0.0.1:3000/api/health`. Isso confirma o serviço, mas não substitui teste visual, validação em GPU física nem suporte ao Grafana 9.3.16.

Neste computador, Node.js 20.20.2, npm 10.2.4 e Go 1.27.4 ficam em `~/.local/opt/`; os comandos estão em `~/.local/bin/`. `~/.profile` e `~/.bashrc` acrescentam esse diretório ao PATH. `~/.bashrc` configura `BASH_ENV=~/.bash_env` antes de retornar em shells não interativos. Os scripts do projeto também acrescentam `~/.local/bin` ao PATH antes de chamar npm ou Go. Abra uma nova sessão Bash depois da configuração.

## Instalação

Instale Node.js 20 e npm 10.2.4 por um gerenciador de versões do usuário ou pelos arquivos oficiais em [nodejs.org](https://nodejs.org/en/download/archive/v20/). Instale Go por um gerenciador do sistema ou pelo arquivo oficial em [go.dev/dl](https://go.dev/dl/). Não use as pastas `node_modules` ou `backend-python/venv` transferidas de outra máquina.

O `.nvmrc` ainda fixa Node.js 20, que chegou ao fim de suporte em 24 de março de 2026. Node.js 24.23.0 é uma linha LTS disponível em 30 de novembro de 2026; foi testada temporariamente neste Linux e passou typecheck, 72 testes Vision3D, build principal e build do painel público. Isso não é uma migração da versão do projeto: antes de alterar `.nvmrc` e `engines`, execute toda a suíte, instalação limpa, lint, builds, CI e smoke test Grafana com essa versão, registre eventuais falhas preexistentes e atualize a matriz de CI. Consulte o [cronograma oficial de releases](https://nodejs.org/en/about/previous-releases) e o [release Node.js 24.23.0](https://nodejs.org/en/blog/release/v24.23.0).

Na raiz do repositório:

```bash
npm ci
go mod download
```

Se o registry estiver instável, repita `npm ci`; não remova nem regenere `package-lock.json`.

O npm usa `https://registry.npmjs.org/`, valida TLS e usa o proxy HTTPS do ambiente quando presente. Se houver `ECONNRESET`, compare `npm ping --loglevel verbose`, `curl -Iv https://registry.npmjs.org/` e `getent ahosts registry.npmjs.org`; não desligue a validação TLS. Faça uma tentativa de `npm ci` em uma cópia separada de `package.json` e `package-lock.json` quando precisar preservar `node_modules` existente. Nesta máquina, os logs registraram resets antes de estabelecer TLS durante downloads paralelos; `npm ping` e `curl` validaram o registry e a cadeia de certificados. A configuração do usuário reduz as conexões simultâneas a quatro e aumenta retries para cinco; `strict-ssl` continua ativado. A auditoria de advisories do npm não respondeu dentro do limite operacional, então a instalação limpa temporária foi feita com `--no-audit`; isso não desativa TLS nem a verificação de integridade do lockfile.

## Validar e compilar

```bash
scripts/dev/check-environment.sh
npm run check:scripts
npm run typecheck
npm run test:ci
npm run lint
go test ./...
scripts/dev/build-plugin.sh
scripts/dev/build-plugin.sh --full
```

O build padrão compila app frontend, painel público e backend para a plataforma local. `--full` compila também os seis targets publicados pelo Mage do SDK: Linux amd64/arm/arm64, Windows amd64 e macOS amd64/arm64. O script verifica os targets disponíveis, remove outputs anteriores antes de compilar e grava um carimbo com hashes dos artefatos e das fontes. O instalador exige esse carimbo e recusa fontes ou artefatos que tenham mudado após o build. ShellCheck é executado por `check:scripts` se estiver instalado; Bash sempre valida a sintaxe dos scripts em `scripts/dev/`.

## Grafana local

Defina `GRAFANA_URL` para um endereço loopback local se a porta não for 3000. O endpoint `/api/health` verifica apenas a saúde do serviço. A instalação nativa padrão costuma usar `/var/lib/grafana/plugins`; confirme o usuário do serviço e o caminho efetivo antes da primeira instalação. Não use este fluxo contra uma URL remota.

Na auditoria de 2 de dezembro de 2026, `grafana-server` estava ativo como `grafana` na versão 12.4.16, com `database: ok`. O endpoint administrativo exige autenticação (`/api/plugins` e `/api/datasources` retornam 401), e a sessão não tinha acesso de leitura ao conteúdo de `/var/lib/grafana/plugins`. Os manifests servidos informaram app 0.1.10 e painel 0.1.11; o SHA-256 do bundle servido do painel divergiu do bundle local 0.1.11, então a instalação coordenada deve substituir esse artefato mesmo com a versão igual.

O log informado mostra `Skipping loading of child plugin as it's a duplicate`, ID `pims-display-preview-panel`. O empacotamento anterior copiava `dist/pims-display-preview-panel` para dentro do app instalado, enquanto o repositório também constrói o plugin público independente nessa pasta. A nova instalação remove apenas a cópia filha no staging descartável, conserva a instalação independente e o Plugin ID, e valida manifesto/versão/hash no diretório independente e na rota pública. Antes de atualizar, o instalador reconhece a cópia independente e a filha antiga; cópias em outros locais causam interrupção para inventário/backup. O app antigo completo, inclusive a filha, permanece no backup para rollback.

O inventário de diretórios e referências a dashboards existentes continua pendente porque `/var/lib/grafana/plugins` requer sudo; os dashboards também não são enumeráveis pela API sem sessão autenticada. O endpoint público prova que o painel foi servido, não revela todos os diretórios nem quais dashboards o referenciam.

Há uma divergência na allowlist: o processo/serviço inspecionado declara somente `GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS=pims-vision-app`. O instalador confere o valor efetivo e exige exatamente `pims-vision-app,pims-display-preview-panel` antes de modificar os diretórios; ele interrompe a instalação sem mexer nos arquivos se essa condição não for atendida. A sessão não tinha permissão para editar o drop-in nem para ler `grafana.ini`.

Depois do build, rode a instalação local somente se `GRAFANA_DEV_INSTANCE=1` identifica explicitamente a instância de desenvolvimento:

```bash
sudo env GRAFANA_DEV_INSTANCE=1 GRAFANA_URL=http://127.0.0.1:3000 \
  scripts/dev/install-local-plugin.sh
```

O script prepara app e painel público em staging independente fora da pasta examinada pelo Grafana. Ele remove do staging do app a cópia filha identificada do painel público e mantém a instalação independente. Plugins que já correspondem integralmente ao build são preservados sem substituição. Um lock evita instalações simultâneas; os dois diretórios são respaldados e ativados como uma transação, com uma única parada/partida do serviço. Após iniciar, aguarda até 120 segundos, com tentativas a cada 2 segundos, até `/api/health` indicar `database: ok` e o serviço permanecer ativo. Esses valores podem ser configurados com `GRAFANA_READY_TIMEOUT_SECONDS` (máximo 86400) e `GRAFANA_READY_INTERVAL_SECONDS` (máximo 60). Depois verifica os manifestos, hashes locais e servidos dos dois bundles, hash do backend e processo associado ao serviço, além de rejeitar cópias duplicadas. Em falha, guarda os artefatos defeituosos e logs, restaura ambos os plugins e valida a recuperação.

Na primeira instalação, ele reinicia o serviço local para descoberta do plugin. Para alterações no manifesto ou backend em uma instalação já existente, reinicie explicitamente:

```bash
sudo env GRAFANA_DEV_INSTANCE=1 GRAFANA_URL=http://127.0.0.1:3000 \
  scripts/dev/install-local-plugin.sh --restart
```

O build local não inclui `MANIFEST.txt` assinado. O Grafana exige plugins assinados por padrão ([documentação de assinaturas](https://grafana.com/docs/grafana/latest/administration/plugin-management/plugin-sign/)); o drop-in dedicado deve permitir somente os dois IDs necessários. Como esta sessão não pode editar a configuração de sistema, aplique uma vez o ajuste abaixo em uma conta autorizada. Ele salva o drop-in anterior com o mesmo nome antes de alterar apenas a allowlist:

```bash
sudo install -d -m 0755 /etc/systemd/system/grafana-server.service.d
dropin=/etc/systemd/system/grafana-server.service.d/90-pims-vision-app.conf
if sudo test -f "$dropin"; then
  sudo cp -a "$dropin" "$dropin.bak.$(date -u +%Y%m%dT%H%M%SZ)"
fi
sudo tee "$dropin" >/dev/null <<'EOF'
[Service]
Environment="GF_PLUGINS_ALLOW_LOADING_UNSIGNED_PLUGINS=pims-vision-app,pims-display-preview-panel"
EOF
sudo systemctl daemon-reload
sudo systemctl restart grafana-server
```

Depois do ajuste e reinício do serviço, rode o instalador coordenado uma vez. Não use curingas nem desative a validação para todos os plugins; remova o drop-in quando versões assinadas estiverem disponíveis.

Alterações somente no frontend podem ser compiladas com `npm run dev` e verificadas recarregando a página; evite watchers duplicados. O serviço pode ser acompanhado com:

```bash
systemctl status grafana-server --no-pager
journalctl -u grafana-server -f
```

Comandos que gravam em `/var/lib/grafana/plugins` ou reiniciam o serviço precisam ser executados localmente por uma conta autorizada. O script recusa URLs que não sejam loopback e exige `GRAFANA_DEV_INSTANCE=1`.

## Data sources e dados

O app reutiliza o datasource PI selecionado/configurado no Grafana. Configure datasource PI de desenvolvimento e suas credenciais na interface administrativa local. Não coloque segredos em Git nem em scripts. Os cenários 3D de demonstração usam dados fictícios e devem permanecer identificados como simulação. A conta auditada não pôde listar datasources, pois a API do Grafana exige autenticação; nenhuma integração PI real foi homologada.

## Diagnóstico e migração

- `scripts/dev/check-environment.sh`: versões e saúde local do Grafana.
- `scripts/dev/check-shell-scripts.sh`: `bash -n`, testes de readiness, testes simulados de instalação coordenada e ShellCheck quando disponível.
- `scripts/dev/build-plugin.sh [--full]`: typecheck, sintaxe de scripts, builds frontend/painel e build/teste Go local ou multiplataforma.
- `scripts/dev/install-local-plugin.sh`: verifica o carimbo/hash do build e a allowlist antes de fazer backup e atualizar app e painel público como uma transação recuperável.
- `systemctl status grafana-server` e `journalctl -u grafana-server -f`: serviço e logs.
- Preserve `.env` e `backend-python/.env` localmente; use os arquivos `.env.example` como referência e nunca os versione.
- Displays 3D são armazenados pelo navegador. Exporte as cenas JSON antes de trocar de perfil ou máquina; não copie perfis de navegador com credenciais.
- Ao migrar novamente, copie somente fonte, documentação e exportações autorizadas; instale dependências a partir dos lockfiles e compile para a plataforma de destino.
