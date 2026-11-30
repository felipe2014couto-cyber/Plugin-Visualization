# Segurança e limites

- A integração Online/Histórico é somente leitura e reutiliza chamadas PI já existentes (`getPiPointsCurrentValues` e `getPiTrendsHistoryForRange`). Não existe API de escrita no módulo 3D.
- Não carrega scripts, materiais ou modelos externos; não usa CDN nem transmite dados.
- O conteúdo importado é JSON validado por versão, tipo, tamanho, identificadores, vetores finitos, cores, bindings e quantidade de objetos.
- Texto de nomes é renderizado pelo React como texto, sem HTML arbitrário.
- Importar não executa código e o plugin não introduz bypass de autorização; bindings só aceitam propriedades/transformações enumeradas.
- A busca de tag segue o datasource PI resolvido e as permissões da sessão Grafana. O JSON guarda UID/metadados identificadores, nunca credenciais.
- Simulação, Online e Histórico são modos mutuamente exclusivos. Falha Online produz indisponibilidade, sem fallback fictício ou transmissão externa.

Pendente: homologação da fonte PI de desenvolvimento e revisão formal de segurança operacional; publicação/compartilhamento 3D e persistência backend também são fases futuras.
