# Biblioteca de equipamentos

| Tipo | Geometria procedural | Animação inicial |
|---|---|---|
| Motor | Carcaça cilíndrica, aletas, caixa de terminais, base e eixo | Giro do eixo |
| Bobina | Núcleo, enrolamento toroidal, flanges e spindle | Giro do enrolamento |
| Rolo | Tambor, eixo e mancais | Rotação |
| Mesa transportadora | Estrutura, pernas, guias e conjunto de rolos | Rotação dos rolos |
| Forno | Corpo, abertura e zona emissiva | Intensidade visual dependente da temperatura |
| Chapa | Placa metálica com linhas de reflexão | Movimento local de demonstração |

A cena inicial acrescenta um piso e reúne duas bobinas (entrada e saída), dois motores, quatro rolos, mesa, chapa e forno numa linha genérica. O piso é parte do cenário do motor, não um equipamento editável da biblioteca.

As dimensões são ilustrativas e não têm escala metrológica. Não dependem de Blender ou modelos externos. Geometrias reconhecíveis e materiais são criados em código e recebem posição, rotação, escala, cor e nome pelo documento.

Bindings de exemplo usam somente tags homologadas pelo operador: motor (`rotationSpeed`, `temperature`, `alarm`), bobina (`position.x`, `rotationSpeed`, `label`), rolo (`rotationSpeed`), mesa (`lineSpeed`), forno (`temperature`, `material.emissiveIntensity`) e chapa (`lineSpeed`, `temperature`, `position.x`). Sem valores e limites validados do processo, esses bindings não definem alarmes nem faixas térmicas reais.
