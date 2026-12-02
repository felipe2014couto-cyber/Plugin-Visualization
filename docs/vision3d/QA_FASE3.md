# Auditoria de QA da Fase 3

## Execuções comparáveis

Ambas as execuções completas usaram Node 20.20.2, npm 10.2.4, resolução/integridade iguais para todos os pacotes comuns entre os lockfiles, Jest com quatro workers e `--coverage=false`, no mesmo host. A revisão base foi executada em worktree isolada no commit `026b49478352c39d9bf03b5a6d8f1952ad338e79`; a atual é `1ef527496465a331fd8e1e95dc38317db82f105d` mais as alterações ainda não commitadas desta homologação. A base não tinha as 11 suítes novas da Visão 3D e suas dependências Three.js.

| Revisão | Suítes | Suítes aprovadas | Testes | Aprovados | Falharam |
| --- | ---: | ---: | ---: | ---: | ---: |
| Base `026b494` | 112 | 103 | 1.279 | 1.240 | 39 |
| Atual | 123 | 115 | 1.360 | 1.320 | 40 |

A suíte focada 3D + resolução PI passou 165/165 testes nesta rodada. Uma execução anterior completa chegou a falhar nos cursores de tendência por concorrência, mas o teste isolado passou; na rodada final ele também passou no conjunto.

## Falhas e regressões

As suítes com falhas na execução atual foram:

- `piVisionConverter`: 7, igual à base.
- `PiPointSearch`: 1, igual à base.
- `DisplayEditor`: 1, igual à base.
- `valueRuntime`: 1, igual à base.
- `MiniSheetsSipDialog`: 1, igual à base.
- `ValueElementView`: 3, igual à base.
- `MiniSheetsPanel`: 25, ante 23 na base. O conteúdo de origem desta área não mudou entre base e atual. A execução exibiu `act()` sobreposto, timeouts e updates assíncronos; a diferença não demonstra regressão originada na Fase 3.
- `App`: 1, igual à base. Um worker emitiu a exceção do React/jsdom de atualização depois do teardown do documento; a assertion restante é de refresh adaptativo.

`piDataSource` teve uma falha na execução de base e passou na execução atual. As 11 suítes/81 assertions novas da Visão 3D passaram. A diferença líquida é uma falha adicional na suíte total (39→40), sem regressão comprovada nas alterações da Fase 3. Não foram desativados testes nem aplicados autofixes fora do escopo. JSONs brutos das execuções estão em `/tmp/pv-baseline-jest.json` e `/tmp/pv-current-final-jest.json` no host da homologação.

## Escopo que continua por validar

Os testes automatizados cobrem registro dos 30 equipamentos, construção, serialização, quatro cenas, regras de conexão, alinhamento e integração do adaptador de dados. Não cobrem interação visual completa dentro do Grafana. A sessão autenticada não foi acessível a esta execução; fontes PI, consultas de tags e modos Online/Histórico com dados reais continuam pendentes. A evidência visual produzida aqui é apenas a captura do harness isolado, em [evidence/isolated-scene-25.png](evidence/isolated-scene-25.png).
