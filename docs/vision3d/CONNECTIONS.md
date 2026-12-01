# Portas de conexão

Equipamentos declaram portas locais no registro central. Cada porta tem identificador, posição, orientação, tipo (fluido, eixo, material ou carga) e, quando aplicável, diâmetro. Na edição, marcadores dourados ajudam a localizar e selecionar visualmente os pontos; eles não são exibidos em modo de visualização. `evaluatePortCompatibility` valida tipos iguais, diâmetros inválidos e diferenças de diâmetro que exigem adaptador.

As regras são apenas uma validação estática: diâmetros diferentes exigem um adaptador e diâmetros ausentes permanecem desconhecidos. O editor ainda não cria nem persiste ligações entre portas, não faz snap/alinhamento ou roteamento, e não propaga estados ou vazão. A integração da validação ao fluxo visual de conexão permanece pendente junto com essas funções de edição.
