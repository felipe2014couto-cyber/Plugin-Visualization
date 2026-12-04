# Programação 3D — Fase 5A.2

O painel usa Monaco e mantém no documento da cena rascunhos de HTML, CSS, JavaScript controlado e JSON declarativo. Cenas anteriores migram para schema v5 sem executar conteúdo. Importar/abrir, salvar e compartilhar uma cena nunca executa programas; execução exige ação explícita no botão **Executar**.

## Modos e ciclo de vida

- **JavaScript controlado:** interpretado por QuickJS/WASM num Web Worker terminável. Disponível somente com a Visão 3D visível no modo Simulação.
- **JSON declarativo:** compatibilidade preservada; o parser estrito valida todos os comandos antes de qualquer override.
- **HTML/CSS:** rascunhos inertes. Preview/overlay seguro fica para a Fase 5C.

Os comandos do JavaScript passam pela mesma DSL validada antes de alcançar o `SceneEngine`. Alterações ficam em overrides transitórios; não mudam documento, histórico ou bindings persistentes. Parar, erro, troca de módulo e encerramento limpam overrides e restauram a cena corrente. Animações são interpoladas no host, sem mensagens por frame.

Consulte [API](PROGRAMMING_API.md), [segurança](PROGRAMMING_SECURITY.md) e [exemplos](PROGRAMMING_EXAMPLES.md). O interpretador oferece a linguagem QuickJS release, não uma promessa de compatibilidade total com todo ECMAScript. PI, rede, DOM, armazenamento do navegador e escrita permanecem indisponíveis. Não iniciar a Fase 5B antes da homologação de segurança em Chromium.
