# Editor de tubulações

O schema v4 guarda cada rota como uma entidade `pipes[]`, com ID, pontos mundiais, diâmetro, cor, opacidade, material, modo de roteamento e referências opcionais de extremidade. Os IDs de equipamento/porta são referências documentais; criar uma rota não cria uma `SceneConnection` nem propaga valores.

No inspetor, escolha uma origem fluida ou deixe-a livre, configure propriedades e inicie o trajeto. Cada clique na área 3D inclui um ponto no plano de trabalho selecionado. O modo ortogonal acrescenta cantos alinhados aos eixos mundiais. Finalize em uma porta escolhida ou como extremidade livre; Escape cancela sem gravar. A rota salva pode ser expandida no inspetor para editar coordenadas, inserir/remover pontos, duplicar, desconectar e mudar as propriedades visuais.

O comprimento exibido é a soma das distâncias entre pontos. A malha é visual, não representa espessura de parede nem cálculo hidráulico. O modo sugerido/automático, curvas/componentes paramétricos, animação de fluxo ligada a dados e busca de desvios de obstáculos não estão implementados. Mover equipamento conectado não reajusta os pontos: a rota preserva as coordenadas e deve ser revisada manualmente. Remover equipamento desconecta as referências correspondentes. O limite combinado continua sendo 500 equipamentos e trajetos; documentos mantêm o limite JSON de 5 MB.
