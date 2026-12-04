# Programação 3D — Fase 5A.2

O painel usa Monaco e mantém no documento da cena rascunhos de HTML, CSS, JavaScript controlado e JSON declarativo. Cenas anteriores migram para schema v5 sem executar conteúdo. Importar/abrir, salvar e compartilhar uma cena nunca executa programas; execução exige ação explícita no botão **Executar**.

## Modos e ciclo de vida

- **JavaScript controlado:** interpretado por QuickJS/WASM num Web Worker terminável. Disponível somente com a Visão 3D visível no modo Simulação.
- **JSON declarativo:** compatibilidade preservada; o parser estrito valida todos os comandos antes de qualquer override.
- **HTML/CSS:** rascunhos inertes. Preview/overlay seguro fica para a Fase 5C.

Em Código, o Monaco fica à esquerda e a prévia mostra a mesma cena/SceneEngine do editor visual à direita; não é criada outra cena nem outro contexto WebGL. O divisor ajusta a proporção dos painéis. Cada lado pode ser maximizado, e o console inferior pode ser recolhido ou redimensionado. O Monaco só monta quando o painel está visível e atualiza `editor.layout()` quando seu tamanho muda.

Os comandos do JavaScript passam pela mesma DSL validada antes de alcançar o `SceneEngine`. Alterações ficam em overrides transitórios; não mudam documento, histórico ou bindings persistentes. Parar, erro, troca de módulo e encerramento limpam overrides e restauram a cena corrente. Animações são interpoladas no host, sem mensagens por frame.

O watchdog de 5,5 s limita somente o Worker do interpretador. Quando o Worker envia `done`, ele é terminado e o watchdog é limpo; animações validadas continuam no SceneEngine até seu limite independente de 10 s. Parar ou encerrar o módulo cancela os frames e restaura a cena.

Consulte [API](PROGRAMMING_API.md), [segurança](PROGRAMMING_SECURITY.md) e [exemplos](PROGRAMMING_EXAMPLES.md). O interpretador oferece a linguagem QuickJS release, não uma promessa de compatibilidade total com todo ECMAScript. PI, rede, DOM, armazenamento do navegador e escrita permanecem indisponíveis. A execução controlada da Fase 5A.2 não habilita JavaScript arbitrário nem criação de equipamentos por código. A homologação visual integrada no Grafana autenticado/CSP permanece pendente.
