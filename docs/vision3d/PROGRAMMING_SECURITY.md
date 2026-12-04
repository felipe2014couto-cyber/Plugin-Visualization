# Segurança da programação 3D

## Fronteira e limites atuais

JavaScript controlado roda no QuickJS/WASM dentro de Web Worker dedicado. O ambiente QuickJS não recebe `window`, DOM, Grafana, cookies, storage, rede, APIs PI/SIP ou instâncias Three.js. A ponte serializa somente métodos allowlisted e snapshots limitados; comandos só são aplicados após nova validação no parser declarativo. O Worker é criado apenas em execução/validação explícita.

O QuickJS impõe 12 MiB de memória, stack de 512 KiB, interrupção em até 4 s, código até 32.000 caracteres, 50 comandos, três animações e até 100 logs. O watchdog de 5,5 s protege somente o interpretador: ao receber `done`, o host termina o Worker e limpa o watchdog, enquanto animações previamente validadas continuam no SceneEngine por até 10 s. Erro/Parar/troca de módulo cancelam frames e limpam overrides. O host continua responsivo porque a interpretação ocorre fora da thread principal. Mensagens e argumentos passam por limites de forma e tamanho. A execução é somente em Simulação fictícia.

Todos os setters alteram apenas a camada temporária do SceneEngine. Ao parar, limpar ou errar, transforms, materiais, etiquetas e visibilidade originais são restaurados e os últimos valores de binding em cache reaplicados. Sem polling adicional, mutação do documento/histórico ou escrita PI. HTML/CSS seguem inertes.

## Evidência automatizada

`ProgrammingRuntime.test.ts`, `Programming3DPanel.test.tsx` e `SceneSerializer.test.ts` cobrem parser, overrides, rascunhos, migração e o término do Worker sem interromper uma animação de 10 s. Um harness standalone no Chromium real carregou os bundles webpack do Worker e o WASM local. Confirmou execução de setter validado, globals privilegiados indisponíveis e interrupção de `while(true){}` enquanto a thread principal avançava. Isso não equivale a homologar o plugin dentro de uma sessão Grafana autenticada; a política CSP nessa sessão não foi validada.

## Alternativas avaliadas

- **QuickJS/WASM + Worker terminável:** escolhido; provê linguagem real, limites de memória/stack e callback de interrupção, e o host pode terminar o Worker bloqueado. O bundle seleciona somente variante release sync (WASM de 491 KiB no bundle de teste não minificado); o código não recebe funções de navegador.
- **AST/Babel interpretado:** seria um subconjunto muito pequeno e caro de manter para loops, funções e semântica JS; pode ser alternativa futura para restringir a gramática, mas o parser Babel sozinho não é sandbox.
- **Interpretador JS isolado em Worker sem WASM:** separa a thread, mas sem mecanismo confiável de interrupção/limite de heap no Worker fica menos adequado para loops e alocação hostis.
- **`eval`/`new Function` no Grafana ou Worker genérico:** rejeitado; dá acesso mais próximo ao contexto privilegiado e não possui limites de memória por runtime. Um Worker de mesma origem, por si só, não é considerado fronteira de segurança.

QuickJS é distribuído sob MIT. O isolamento reduz os recursos disponíveis, mas qualquer mudança da ponte/API precisa repetir os testes de segurança em Chromium.
