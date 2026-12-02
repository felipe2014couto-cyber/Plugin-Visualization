# Diagnóstico local da integração PI

## O que o estado do app significa

O indicador global chama `checkPiConnection()` quando o usuário está autenticado. Essa verificação resolve uma fonte pelo tipo `gridprotectionalliance-osisoftpi-datasource` e executa `testDatasource()`. Portanto, a mensagem de indisponibilidade indica que a seleção/resolução da fonte ou esse teste falhou; ela não prova que uma consulta específica de tag falhou.

A Visão 3D usa `GrafanaDataAdapter`, que chama os mesmos `getPiPointsCurrentValues` e `getPiTrendsHistoryForRange` usados pelo app e pelos displays 2D. O editor 3D mantém polling e estado de erro próprios via `DataSubscriptionManager`. Não foi encontrada uma segunda implementação de cliente PI na Visão 3D. Assim, uma diferença de comportamento pode estar na seleção de bindings, no UID gravado na cena ou no momento da consulta; precisa ser comparada com uma tag/consulta autorizada para identificar qual.

## Diagnósticos agora exibidos

- Nenhuma fonte PI na organização atual: orientar o administrador a verificar a organização e a provisionar a fonte.
- Várias fontes PI sem uma padrão: selecionar uma fonte PI como padrão na organização atual.
- HTTP 401/403 no teste: conferir credenciais configuradas na fonte e permissões do usuário no Grafana/PI.
- Outros erros: mostrar mensagem saneada do datasource, limitando seu tamanho e removendo URLs e valores que pareçam credenciais.

Quando há uma única fonte PI, ela é selecionada automaticamente; quando há várias, uma fonte marcada como padrão é preferida. Um vínculo salvo na cena mantém o UID da fonte. A busca de tags sem UID explícito depende da seleção automática. Não alteramos UID, credenciais ou configuração do banco migrado nesta correção.

## Evidência e limite desta homologação

Na verificação local mais recente, Grafana 12.4.16 responde em `/api/health` com `database: ok`. Os endpoints administrativos `/api/org`, `/api/datasources` e `/api/plugins` retornam HTTP 401 sem a sessão autenticada. A rota do app responde com redirecionamento de login; os arquivos públicos de app e painel foram servidos com versões e hashes iguais ao build local. Isso comprova disponibilidade dos artefatos, não uma sessão autenticada nem uma consulta PI. A captura fornecida pela usuária mostrou o app aberto com o aviso `PI System: Data Source indisponível` em modo de demonstração; não identifica a organização, fonte, UID ou a causa do `testDatasource()`.

Não há navegador autenticado nem ferramenta de depuração de navegador nesta sessão. Portanto não foi possível conferir fontes/UIDs, permissões, credenciais, conectividade, status do teste da fonte, pesquisa/valores de tags ou comparar requisições de displays 2D e 3D. Não é possível atribuir a causa à configuração externa sem essas evidências. Nenhuma credencial ou consulta industrial foi usada.

Para fechar o diagnóstico, um usuário autorizado deve verificar em **Conexões → Fontes de dados** se há fonte PI na organização ativa e se existe uma padrão; executar **Salvar e testar**; e então informar apenas o resultado/status HTTP e o nome/UID redigidos. Não compartilhar credenciais, URLs internas, nomes de tags ou respostas PI. Sem essa evidência não há base para apontar uma configuração específica ou dizer que a comunicação com o PI foi homologada.

## Roteiro de homologação somente leitura

1. Anote a organização selecionada no Grafana (nome substituído por `ORG-REDACTED`). Em **Conexões → Fontes de dados**, filtre pelo plugin `gridprotectionalliance-osisoftpi-datasource`; registre somente quantidade, se há padrão e UID substituído por `UID-REDACTED`. Não abra nem exporte campos de senha/token.
2. Execute **Salvar e testar** na fonte já configurada e registre apenas sucesso/falha, status HTTP e texto saneado. Não altere autenticação nem endpoint durante a coleta.
3. Em **Explorar**, pesquise uma tag de teste que já esteja autorizada, consulte o valor atual e depois um intervalo histórico curto. Anote apenas tipo de resposta, unidade presente/ausente, timestamp/qualidade presentes/ausentes e códigos de estado; substitua o nome da tag por `TAG-REDACTED` e não copie valores industriais.
4. Em um documento de teste, valide **Simulação** sem datasource. Em **Online**, vincule a tag autorizada a um equipamento e confira polling, qualidade e timestamp. Em **Histórico**, escolha o mesmo intervalo do Explore; a ausência de resultado deve aparecer como ausência/erro, nunca como dado simulado. As consultas são somente leitura; não usar ações de escrita nem ações industriais.
5. Para comparar display 2D e 3D, repita a mesma tag e janela autorizadas, registrando apenas se cada modo enviou consulta, método, status, duração e texto de erro saneado. Não exporte a cena real.

Para coletar evidência: abra DevTools → **Network**, marque *Preserve log*, filtre por `datasource`/`query`, execute apenas esses passos e copie método, status, duração e nomes de campos genéricos. Em **Console**, copie somente mensagens do app/datasource após remover URL/host, organization ID, UID, tag, WebId, valores e qualquer header/cookie/token. Nunca compartilhe `Authorization`, `Cookie`, payload bruto, resposta PI ou HAR. Uma captura com esses campos ocultos e as evidências redigidas acima é suficiente para distinguir fonte não resolvida, falta de permissão, falha de `testDatasource()` e falha da consulta.
