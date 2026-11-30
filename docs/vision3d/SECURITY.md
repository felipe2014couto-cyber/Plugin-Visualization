# Segurança e limites

- A demonstração não escreve tags, não controla equipamentos e não comunica com PLCs.
- Não carrega scripts, materiais ou modelos externos; não usa CDN nem transmite dados.
- O conteúdo importado é JSON validado por versão, tipo, tamanho, identificadores, vetores finitos, cores, bindings e quantidade de objetos.
- Texto de nomes é renderizado pelo React como texto, sem HTML arbitrário.
- Importar não executa código e o plugin não introduz bypass de autorização.
- A fase 1 não consulta ambientes industriais, usa credenciais ou altera backend/dashboard.

Pendente: segurança da integração futura com dados autorizados, publicação/compartilhamento 3D, persistência de backend e revisão formal do fluxo de extensões antes de permitir qualquer código personalizado.
