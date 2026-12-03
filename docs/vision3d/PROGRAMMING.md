# Programação 3D — Fase 5A

A Visão 3D disponibiliza um painel inicial de programação com abas HTML, CSS e JavaScript baseado no Monaco já fornecido pelo Grafana. O conteúdo fica como rascunho em memória nesta entrega. Não há persistência, integração com objetos da cena nem execução de scripts.

O botão **Executar** permanece desabilitado. O painel exibe e valida apenas os limites de tamanho (64.000 caracteres por linguagem). A execução arbitrária só poderá ser habilitada depois de a arquitetura de isolamento e cancelamento ser verificada em Chromium real, com os testes descritos em [PROGRAMMING_SECURITY.md](PROGRAMMING_SECURITY.md).

O editor de programação 2D e sua prévia não são reutilizados como runtime 3D: esse módulo fornece dados PI/SIP ao documento e tem objetivos de compatibilidade diferentes. Nenhuma credencial, binding ou objeto interno do Grafana é fornecido ao rascunho 3D.

## Estado da entrega

- Fase 5A parcial: painel Monaco, três linguagens, console informativo e limites por linguagem.
- Validação de sintaxe, formatação, histórico, exemplos industriais, API executável, salvamento e prévia ainda não implementados.
- Sem alterações de schema: o código não é persistido nem executado.
- Fases 5B e 5C não iniciadas.

## Preservação do rascunho

O editor de código 3D é carregado sob demanda na primeira abertura e continua montado quando fechado; reabrir a aba conserva o rascunho em memória. O rascunho ainda não é persistido após recarregar a página. A execução arbitrária permanece desativada até homologação do isolamento no Chromium.
