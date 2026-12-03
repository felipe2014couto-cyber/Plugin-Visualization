# Segurança da programação 3D

## Situação atual

Não existe executor 3D nesta entrega e os controles de executar/parar ficam desabilitados. Essa restrição é intencional: a sessão não disponibilizou Chromium ou Playwright para testar isolamento, CSP, cancelamento de loops bloqueantes, requisições externas, navegação, mensagens malformadas e limites de recursos em navegador real.

O painel não injeta o conteúdo no DOM da cena, não cria iframe, não recebe dados PI/SIP, não acessa o datasource e não concede instâncias Three.js ao código editado. A validação atual verifica somente o tamanho máximo de cada aba (64.000 caracteres); não é um parser nem uma fronteira de segurança.

## Critérios para habilitar execução

Antes de ativar execução arbitrária, implementar e validar em Chromium um executor isolado e descartável, com CSP efetiva, sem `allow-same-origin`, sem rede e sem acesso ao DOM principal. Cada mensagem deve validar origem opaca junto com `event.source`, nonce de sessão, versão, tipo, tamanho, estrutura e limites de frequência. O host deve aceitar apenas comandos declarativos allowlisted e argumentos limitados. O executor precisa ser cancelável mesmo diante de loop infinito e deve ser destruído ao parar, ao atingir limite ou ao ocorrer erro.

Não fornecer tokens, cookies, credenciais, bindings sem autorização, escrita PI, instâncias Grafana/Three.js, navegação ou comandos industriais. Um iframe isolado/CSP isolada não é prova suficiente de segurança.

## Homologação necessária

Usar Chromium real para verificar DOM/cookies do host inacessíveis, rede bloqueada, navegação bloqueada, mensagens falsas/oversized rejeitadas, quantidade/timers limitada, loop infinito encerrável, importação sem execução automática e desmontagem sem retenção de recursos. Registrar que os testes de interface são de harness ou da instalação Grafana; não confundir os dois ambientes.
