# Exemplos da programação 3D

Os botões no painel carregam exemplos editáveis na DSL JSON v1. Eles não executam ao carregar. O usuário precisa revisar o conteúdo e clicar em **Executar DSL**; **Parar** cancela animações e restaura propriedades.

- **Motor:** altera a cor e o nome de um motor existente e registra uma mensagem fictícia. A velocidade de rotação de processo ainda não é controlada pela DSL.
- **Tanque:** altera a cor e o nome de um tanque existente para indicar um nível fictício de 65%. Não cria um medidor geométrico, calcula nível nem aciona dados industriais.
- **Rolos:** anima a transformação do objeto rolo uma vez durante 2,5 segundos. Isso demonstra a animação declarativa finita; não simula a rotação individual do eixo ou um processo.

Os exemplos escolhem um objeto existente compatível e usam seu ID da cena aberta. Se não houver motor/tanque/rolo daquele tipo, adicione-o primeiro no editor visual e retorne ao código. Não há integração PI nesta DSL.
