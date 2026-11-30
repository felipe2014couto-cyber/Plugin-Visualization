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
# Catálogo procedural

O registro contém 30 equipamentos: os seis originais mais bomba centrífuga, bomba vertical, válvula borboleta, válvula gaveta, válvula esfera, tubo reto, curva 90°, conexão T, flange, tanque vertical, tanque horizontal, reservatório retangular, silo, ventilador industrial, torre de resfriamento, trocador de calor, cilindro hidráulico, esteira transportadora de correia, ponte rolante, talha, laminador de quatro cilindros, desbobinador, bobinador e torre de sinalização.

As geometrias utilizam componentes compostos e peças nomeadas (carcaça, eixo, flange, pás, níveis e gancho). A interface oferece busca por nome/descrição, filtro por categoria e favoritos locais. Cada definição informa propriedades com limites, bindings compatíveis, animações e portas. Campos dimensionais alteram a escala visual dentro de limites; não representam especificações reais. Consulte [desenvolvimento de equipamentos](EQUIPMENT_DEVELOPMENT.md) e [portas](CONNECTIONS.md).

O catálogo completo planejado ainda não inclui todas as peças de infraestrutura, instrumentação e formatos listados no plano, como curvas de 45°, conexões Y, válvulas de controle, medidores, passarelas e estruturas metálicas completas.
