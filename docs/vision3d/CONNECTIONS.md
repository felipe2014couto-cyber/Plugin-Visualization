# Portas e ligações de cena

Os 30 tipos de equipamento são declarados no registro modular. Os que possuem portas descrevem identificador, posição local, direção, tipo (fluido, eixo, material ou carga) e, quando aplicável, diâmetro. Na edição, os marcadores dourados mostram essas portas; as ligações do documento são desenhadas entre suas posições projetadas.

O editor permite criar, editar e remover ligações. Elas são persistidas em `SceneDocument.connections`, exportadas/importadas no JSON e removidas junto com um equipamento excluído. O serializer rejeita referências a equipamentos ou portas ausentes, auto ligações, conexões incompatíveis e pares duplicados. Cenas antigas sem a propriedade continuam válidas.

`evaluatePortCompatibility` aceita tipos iguais e diâmetros desconhecidos; tipos diferentes ou diâmetros inválidos são rejeitados. Diâmetros conhecidos diferentes podem ser salvos com aviso de que é necessário um adaptador. O alinhamento básico calcula posição e rotação em coordenadas mundiais com rotação XYZ, escala e posição local da porta. A prévia não modifica a cena; confirmar altera apenas a transformação do equipamento de destino e cancelar descarta o cálculo. A linha de prévia compara as posições atuais das portas; o resumo informa que o destino será movido e rotacionado. A conexão visual continua sendo salva separadamente. Não há roteamento nem propagação de valores físicos.

Snap em grade e ferramentas geométricas de edição estão na Fase 4B. Snap automático de proximidade com destaque de portas permanece parcial: use a prévia explícita de alinhamento, que preserva as regras de compatibilidade e não cria conexão automaticamente. Roteamento e adaptadores físicos ainda não são modelados. Um adaptador precisa ser representado explicitamente antes que uma ligação com diâmetros diferentes possa ser tratada como fisicamente compatível.
# Rotas e conexões

`SceneConnection` continua sendo uma ligação visual de portas. `ScenePipeRoute` é uma geometria persistida independente, com referências opcionais de origem/destino; não cria conexão automaticamente, nem calcula hidráulica ou propaga propriedades. O snap de portas é uma transformação de equipamento separada. Se o equipamento conectado for removido, suas referências na rota são apagadas e os pontos permanecem para revisão manual. Ver `PIPING.md`.
