# Segurança da programação 3D

## Fronteira efetiva nesta fase

O painel não executa o texto JavaScript. A aba usa o parser JSON nativo para ler uma DSL declarativa e passa comandos tipados por uma allowlist ao host. Esse caminho evita criar um contexto que receba sessão Grafana, DOM, rede, storage, PI/SIP ou referências Three.js. `JSON.parse` não interpreta funções, loops nem propriedades executáveis.

O validador rejeita chaves extras, operações desconhecidas, IDs que não existem na cena, cores inválidas, vetores não finitos ou fora da faixa e campos com tipos/tamanhos incorretos. A lista completa é validada antes da primeira alteração. Limites: 32.000 caracteres, 50 comandos, 160 caracteres por texto, no máximo três animações de 100 ms a 10 s. As animações são interpoladas por `requestAnimationFrame` do host; não existe callback ou timer fornecido pelo usuário.

Os overrides são uma camada visual temporária do `SceneEngine`, sem mudar o estado React serializado, documento, histórico, bindings ou armazenamento. Só podem ser executados em Simulação fictícia. Enquanto ativos, têm precedência visual sobre bindings e animações; as amostras continuam atualizadas no fluxo existente e voltam a prevalecer ao parar o overlay. Uma edição manual encerra o overlay antes de atualizar o objeto. Parar cancela frames e restaura a cena corrente. A mudança de cena, fechamento do painel ou saída do módulo também limpa os overrides. Não há API de escrita PI, comandos industriais, polling adicional ou consulta de bindings pelo runtime.

## Limitações e caminho futuro

HTML e CSS são mantidos como rascunho inerte, sem aplicação ao DOM principal ou a um iframe. Não existe executor de JavaScript arbitrário, Worker ou iframe de execução nesta fase. A DSL limita a superfície de capacidade e não depende de uma fronteira sandbox para restringir código, mas a interface precisa ser homologada em Chromium antes da aceitação visual final.

JavaScript arbitrário só pode ser reconsiderado depois de um executor com origem opaca, CSP efetiva, canal exclusivo, validação integral e capacidade demonstrada de interromper loops bloqueantes. Worker de mesma origem isolado ou iframe sozinho não basta. Importações e exemplos nunca são executados automaticamente; autorização futura terá de ser vinculada ao hash da revisão do conteúdo.

## Evidência automatizada

`ProgrammingRuntime.test.ts` verifica parser estrito, chaves/comandos allowlisted, referências, vetores, cores, limites e interpolação. `Programming3DPanel.test.tsx` verifica aplicação/restauração do runtime e preservação do rascunho. Um harness executou o parser compilado no Chromium 141 em `about:blank`: DSL válida aceita; JavaScript com loop/fetch, comando desconhecido, ID ausente e JSON inválido rejeitados; sem mutação e sem pedidos de rede. O harness também confirmou que o documento opaco não consegue ler cookies nem localStorage. Isso não valida acesso ao Grafana autenticado nem testa um executor de código arbitrário, pois esse executor não existe.
