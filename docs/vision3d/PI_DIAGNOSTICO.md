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

Na sessão local, Grafana 12.4.16 responde em `/api/health` com `database: ok`. A consulta não autenticada a `/api/plugins` retorna HTTP 401 e o diretório `/var/lib/grafana/plugins` não é legível pelo usuário da sessão. Não foi possível ler, com os privilégios atuais, a lista de datasources/UIDs da organização, verificar credenciais, consultar tag autorizada, comparar uma consulta 2D/3D no navegador ou acessar os logs do serviço. A captura recebida mostra o aviso de datasource indisponível em modo de demonstração, mas não identifica qual destas condições ocorreu.

Para fechar o diagnóstico, um usuário autorizado deve verificar em **Conexões → Fontes de dados** se há fonte PI na organização ativa e se existe uma padrão; executar **Salvar e testar**; e então informar apenas o resultado/status HTTP e o nome/UID redigidos. Não compartilhar credenciais, URLs internas, nomes de tags ou respostas PI. Sem essa evidência não há base para apontar uma configuração específica ou dizer que a comunicação com o PI foi homologada.
