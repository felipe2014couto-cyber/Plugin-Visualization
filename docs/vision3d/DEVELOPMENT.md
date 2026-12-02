# Desenvolvimento

Pré-requisitos: Node.js 20 ou superior e npm conforme `packageManager` no `package.json`.

Para recuperar ou migrar a máquina de desenvolvimento, siga [configuração do ambiente](ENVIRONMENT_SETUP.md). Os scripts `scripts/dev/check-environment.sh`, `scripts/dev/build-plugin.sh` e `scripts/dev/install-local-plugin.sh` verificam ferramentas, constroem frontend/backend e atualizam uma instância Grafana local com backup.

```bash
npm ci
npm run typecheck
npm run test:ci
npm run lint
npm run build
```

O `npm run dev` acompanha o plugin por webpack segundo a configuração atual do repositório. Para usar a integração, configure no Grafana um datasource PI já suportado pelo projeto e com acesso autorizado; a busca PI usa o datasource atual resolvido pelo app. Use **Online** para snapshots, escolha 5, 10, 30 ou 60 segundos e **Histórico** para consultar o instante escolhido. A integração 3D não fornece credenciais nem cria datasource.

Para homologar localmente, `docker-compose.yaml` usa Grafana 12; o manifesto declara suporte a partir de 9.3.16. `npm run server` exige Docker disponível e um build prévio (`npm run build`). A execução do Grafana local deve usar apenas datasource/fixtures de desenvolvimento. Os testes Jest cobrem schema, normalização, bindings e cancelamento; eles não homologam conexão PI real nem WebGL do Grafana.

Ao adicionar um equipamento, atualize `EquipmentType`, `createSceneObject`, `EquipmentFactory` e os testes. Recursos compartilhados dentro da cena são deduplicados no descarte; não compartilhe recursos entre cenas independentes sem definir ownership. Grade, eixos e sombras podem ser ligados/desligados na barra de ferramentas; sombras iniciam desligadas para preservar desempenho.
# Validação da biblioteca

`npx jest src/vision3d --runInBand --no-coverage` cobre o registro dos 30 tipos, construção procedural, portas e round-trip do serializer. Use também `npm run typecheck`, lint focado, `npm run build` e `npm run build:public-panel`. O smoke test no navegador e a medição de performance devem indicar versão do Grafana e se o WebGL usa GPU física ou software.

O harness quantitativo `scripts/dev/benchmark-vision3d.cjs` usa Playwright Chromium local e empacota o motor/fábricas do projeto. Aponte `PLAYWRIGHT_MODULE` para `require.resolve('playwright')`, execute o arquivo com Node e informe o diretório temporário de saída. `VISION3D_BENCHMARK_REPETITIONS`, `VISION3D_BENCHMARK_WARMUP_MS` e `VISION3D_BENCHMARK_SAMPLE_MS` controlam repetições e duração. O host precisa oferecer dependências do Chromium e WebGL; um navegador/headless com SwiftShader é evidência isolada e não substitui a homologação no Grafana. Veja `PERFORMANCE.md` para o resultado exploratório, sua limitação e a matriz de homologação ainda pendente. A versão mínima Grafana 9.3.16 também não foi validada novamente nesta fase.
