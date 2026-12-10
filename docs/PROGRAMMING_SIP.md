# Programming com PIMS e SIP

O Programming pode usar PI Tags, dados SQL do SIP, ou as duas fontes na mesma visualização. O switch **Usar dados do SIP** vem desligado; com ele desligado, nenhuma chamada SIP é feita. A pesquisa e os dados PIMS continuam disponíveis quando SIP está ligado.

## JavaScript

Somente PIMS:

```javascript
const valor = window.pimsVision.piPointsByName["SINUSOID"]?.value;
```

Somente SIP:

```javascript
const linhas = window.pimsVision.sip?.rows ?? [];
```

PIMS e SIP juntos:

```javascript
const producao = window.pimsVision.sip?.rows?.[0]?.PRODUCAO;
const temperatura = window.pimsVision.piPointsByName["MOTOR_TEMP"]?.value;
```

O contexto SIP contém `enabled`, `status`, `columns`, `rows`, `rowCount`, `truncated` e `updatedAt`. Os nomes das colunas e tipos dos valores retornados pelo serviço são preservados. Em falhas, `status` indica o erro; se havia resultado, ele é mantido com `stale: true`.

O Programming detecta automaticamente uma função global chamada `atualizar` ou `updatePanel` e a registra para atualizações. Nesse caso, não registre também essa função em `pims-vision-update`, pois ela seria chamada duas vezes. Para usar outro nome de função, pode registrar um listener próprio:

```javascript
window.addEventListener("pims-vision-update", renderizar);
```

## SQL, sessão e atualização

As consultas são executadas apenas ao clicar **Executar consulta**, ao atualizar manualmente um símbolo já adicionado, ou pelo modo de atualização persistido. O padrão é **Somente manual**. Os modos automáticos são **Acompanhar display** e **Intervalo** (30 segundos a 1 hora). Uma execução em andamento impede uma duplicata daquele símbolo.

O serviço SIP verifica a sessão pelo cookie HttpOnly. O Programming não recebe nem salva senha, cookie, token ou objeto Oracle. Consultas usam `runOracleQuery`, com binds enviados em `params`; nunca concatene valores de usuário na string SQL. Binds `:data_inicio`/`:start_date` e `:data_fim`/`:end_date` recebem o período atual do display quando usados. Parâmetros definidos no editor têm precedência.

O serviço SIP continua responsável pela política somente leitura, permissões Oracle, limite de resultados, timeout e rate limit. O iframe segue com `sandbox="allow-scripts"`, sem `allow-same-origin`; sua CSP bloqueia conexões e recursos externos. O contexto enviado ao iframe inclui somente resultados SQL autorizados e pontos PI selecionados.

Displays anteriores sem configuração `sip` continuam válidos. Resultados SQL permanecem em memória e não são gravados no display. Compartilhamentos públicos de displays com Programming SIP habilitado são bloqueados; Programming somente PIMS continua compartilhável conforme as regras atuais.
