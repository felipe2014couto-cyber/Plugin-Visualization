# Portas e ligações de cena

Os 30 tipos de equipamento são declarados no registro modular. Os que possuem portas descrevem identificador, posição local, direção, tipo (fluido, eixo, material ou carga) e, quando aplicável, diâmetro. Na edição, os marcadores dourados mostram essas portas; as ligações do documento são desenhadas entre suas posições projetadas.

O editor permite criar, editar e remover ligações. Elas são persistidas em `SceneDocument.connections`, exportadas/importadas no JSON e removidas junto com um equipamento excluído. O serializer rejeita referências a equipamentos ou portas ausentes, auto ligações, conexões incompatíveis e pares duplicados. Cenas antigas sem a propriedade continuam válidas.

`evaluatePortCompatibility` aceita tipos iguais e diâmetros desconhecidos; tipos diferentes ou diâmetros inválidos são rejeitados. Diâmetros conhecidos diferentes podem ser salvos com aviso de que é necessário um adaptador. Essa relação é apenas visual/documental: não alinha equipamentos, não roteia tubulações e não propaga vazão, pressão, comandos ou outros valores físicos.

Snap avançado, alinhamento automático, roteamento e ferramentas complexas de edição permanecem na Fase 4. Um adaptador precisa ser representado explicitamente antes que uma ligação com diâmetros diferentes possa ser tratada como fisicamente compatível.
