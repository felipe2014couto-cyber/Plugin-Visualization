# Programação 3D — Fase 5A

O painel de programação interna da Visão 3D usa o Monaco fornecido pelo Grafana e mantém um rascunho em memória com abas HTML, CSS e JavaScript. HTML e CSS são editáveis, mas ainda não são aplicados à cena. A aba JavaScript é interpretada estritamente como JSON da DSL versionada `1`; JavaScript arbitrário nunca é executado.

O runtime declarativo valida o documento inteiro antes de aplicar qualquer comando. Comandos autorizados: inspeção resumida (`inspect`), log (`log`), alteração temporária de nome, cor hexadecimal, visibilidade e transformações (`position`, `rotation`, `scale`), além de animações finitas. O Monaco fornece diagnóstico JSON e snippets de autocomplete para a DSL. O contrato e exemplos estão em [PROGRAMMING_API.md](PROGRAMMING_API.md) e [PROGRAMMING_EXAMPLES.md](PROGRAMMING_EXAMPLES.md).

## Execução e ciclo de vida

Os comandos só podem ser executados no modo Simulação fictícia. Eles formam uma camada visual temporária do `SceneEngine`; não alteram `SceneDocument`, histórico, bindings nem armazenamento. Enquanto ativa, a camada de programação tem precedência visual sobre bindings e animação do motor; os bindings continuam sendo atualizados e voltam a prevalecer quando o overlay é parado. Edições manuais encerram o overlay antes de atualizar a cena. Parar, fechar, sair da Visão 3D ou trocar de cena restaura os valores da cena corrente. Animações usam `requestAnimationFrame` controlado pelo host, limitado a três animações e dez segundos cada; o botão Parar cancela todos os frames pendentes.

A DSL é um mecanismo de dados validado, não um sandbox de JavaScript. Não oferece loops, funções, imports, DOM, rede, armazenamento, datasource, PI, SIP, acesso a Three.js ou comandos industriais. A camada temporária não duplica polling nem consulta bindings por frame. O executor não habilita a Fase 5B. O parser passou em testes Jest e em Chromium 141 num harness `about:blank` com bibliotecas temporárias em `/tmp`. Isso não é a homologação visual do app no Grafana nem uma validação de sandbox para código arbitrário.

## Limites atuais

- 32.000 caracteres na aba de comandos, 50 comandos, mensagem de log com 160 caracteres.
- No máximo três animações, com duração entre 100 ms e 10 s.
- Vetores finitos; posição até 10.000 unidades, rotação até 200π radianos e escala de 0,05 a 100.
- Cor no formato `#RRGGBB`; nome entre 1 e 160 caracteres.
- Rascunho somente em memória: recarregar a página o descarta.
- HTML/CSS não são renderizados como overlay; não há persistência do código, acesso de leitura a objetos por API, opacidade, subscription ou conexão PI.

Importar JSON de cena nunca autoriza nem executa código: a cena atual não persiste a DSL. Exemplos são texto editável e não são executados automaticamente.

## Estado

Fase 5A: editor, DSL declarativa validada, alterações transitórias, animações finitas, exemplos básicos e testes unitários implementados. Persistência, overlays HTML/CSS e execução de JavaScript arbitrário continuam desativados. A Fase 5B não foi iniciada.
