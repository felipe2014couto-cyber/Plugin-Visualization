# Desempenho e medições

O motor atual usa um loop de renderização Three.js e atualizações incrementais. InstancedMesh é usado onde há repetição visual local (como rolos, aletas e parafusos); não existe cache global de geometrias compartilhadas porque `ResourceManager` descarta os recursos na remoção de cada equipamento.

O rodapé do editor mostra FPS médio da janela, frame time médio, objetos, draw calls, triângulos e contagens de geometrias/materiais. Em navegadores que expõem `performance.memory`, também mostra heap JavaScript; esse valor não é memória total do processo/GPU. O motor mede o tempo até o primeiro frame. CPU e tempo de desmontagem ainda precisam de medição externa controlada.

## Benchmark reproduzível pendente

Construir cenas com 25, 50, 100, 250 e 500 objetos usando o mesmo equipamento repetido, exportar os JSONs e testar no mesmo navegador, resolução, versão do Grafana e dispositivo. Registrar GPU física, virtual ou renderização por software, tempo de abertura e descarte, FPS/frame time, draw calls, triângulos, geometrias/materiais, memória e CPU do processo observáveis. Repetir pelo menos três vezes e publicar mediana, ambiente e arquivo de cena.

Não há números publicados nesta fase: o benchmark ainda não foi executado em navegador. Esta sessão não dispõe de Chromium/Firefox nem de ferramenta de captura/automação do navegador. O acesso a `/dev/dri` existe, mas isso sozinho não demonstra que um navegador use GPU física. O limite de 500 objetos do serializer permanece. Níveis de detalhe, limite configurável de resolução/sombras, cache seguro por referência e otimização para GPU física seguem como trabalho futuro.
