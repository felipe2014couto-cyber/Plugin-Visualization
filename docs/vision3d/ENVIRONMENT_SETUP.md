# Ambiente de desenvolvimento

## Requisitos do projeto

- Node.js 20 ou superior; `.nvmrc` fixa a linha 20.
- npm 10.2.4, conforme `packageManager` no `package.json`.
- Go 1.21 ou superior, conforme `go.mod`.
- Git, Python 3 e `curl` para os scripts locais.
- Grafana local para smoke tests. O manifesto declara Grafana 9.3.16 ou superior.
- WebGL disponível no navegador para validar a cena 3D.

O desenvolvimento auditado em 1 de dezembro de 2026 usa Ubuntu 26.04 LTS, x86_64, 8 núcleos, aproximadamente 9 GiB de RAM e uma GPU VMware SVGA. A instalação do Grafana é nativa, versão 12.4.16, e o health endpoint local responde em `http://127.0.0.1:3000/api/health`. Isso confirma o serviço, mas não substitui teste visual, validação em GPU física nem suporte ao Grafana 9.3.16.

## Instalação

Instale Node.js 20 e npm 10.2.4 por um gerenciador de versões do usuário ou pelos arquivos oficiais em [nodejs.org](https://nodejs.org/en/download/archive/v20/). Instale Go por um gerenciador do sistema ou pelo arquivo oficial em [go.dev/dl](https://go.dev/dl/). Não use as pastas `node_modules` ou `backend-python/venv` transferidas de outra máquina.

O `.nvmrc` ainda fixa Node.js 20, que está fora de manutenção segundo o arquivo oficial de releases. Esta recuperação manteve a versão declarada pelo repositório; planeje uma atualização compatível de Node.js em uma alteração separada.

Na raiz do repositório:

```bash
npm ci
go mod download
```

Se o registry estiver instável, repita `npm ci`; não remova nem regenere `package-lock.json`.

## Validar e compilar

```bash
scripts/dev/check-environment.sh
npm run typecheck
npm run test:ci
npm run lint
npm run build
npm run build:public-panel
go test ./...
go run github.com/magefile/mage buildAll
```

O build combinado pode ser executado por `scripts/dev/build-plugin.sh`. O frontend principal vai para `dist/`; o Magefile usa o SDK oficial do Grafana para compilar o backend nas arquiteturas suportadas.

## Grafana local

Defina `GRAFANA_URL` para um endereço loopback local se a porta não for 3000. O endpoint `/api/health` verifica apenas a saúde do serviço. A instalação nativa padrão costuma usar `/var/lib/grafana/plugins`; confirme o usuário do serviço e o caminho efetivo antes da primeira instalação. Não use este fluxo contra uma URL remota.

Depois do build, rode a instalação local somente se `GRAFANA_DEV_INSTANCE=1` identifica explicitamente a instância de desenvolvimento:

```bash
sudo env GRAFANA_DEV_INSTANCE=1 GRAFANA_URL=http://127.0.0.1:3000 \
  scripts/dev/install-local-plugin.sh
```

O script informa a versão existente e move a instalação anterior para uma pasta de backup fora do diretório examinado pelo Grafana antes de ativar a nova versão. Na primeira instalação, ele reinicia o serviço local para descoberta do plugin. Para alterações no manifesto ou backend em uma instalação já existente, reinicie explicitamente:

```bash
sudo env GRAFANA_DEV_INSTANCE=1 GRAFANA_URL=http://127.0.0.1:3000 \
  scripts/dev/install-local-plugin.sh --restart
```

Se os logs indicarem bloqueio por assinatura, permita somente este ID no arquivo de configuração da instância local, após salvar uma cópia:

```ini
[plugins]
allow_loading_unsigned_plugins = pims-vision-app
```

Reinicie o serviço local depois de alterar essa configuração. Não use curingas nem desative a validação para todos os plugins; remova a exceção quando uma versão assinada estiver disponível.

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
- `scripts/dev/build-plugin.sh`: typecheck, build frontend/painel e build/teste Go.
- `scripts/dev/install-local-plugin.sh`: backup, atualização local e verificação de saúde/manifesto.
- `systemctl status grafana-server` e `journalctl -u grafana-server -f`: serviço e logs.
- Preserve `.env` e `backend-python/.env` localmente; use os arquivos `.env.example` como referência e nunca os versione.
- Displays 3D são armazenados pelo navegador. Exporte as cenas JSON antes de trocar de perfil ou máquina; não copie perfis de navegador com credenciais.
- Ao migrar novamente, copie somente fonte, documentação e exportações autorizadas; instale dependências a partir dos lockfiles e compile para a plataforma de destino.
