# Desempenho e medições

O motor atual usa um loop de renderização Three.js e atualizações incrementais. InstancedMesh é usado onde há repetição visual local (como rolos, aletas e parafusos); não existe cache global de geometrias compartilhadas porque `ResourceManager` descarta os recursos na remoção de cada equipamento.

O rodapé do editor mostra FPS, quantidade de objetos e draw calls observados na última amostra. O protótipo ainda não registra frame time, triângulos, contagem de geometrias/materiais, memória observável, tempo de carregamento ou desmontagem.

## Benchmark reproduzível pendente

Construir cenas com 25, 50, 100, 250 e 500 objetos usando o mesmo equipamento repetido, exportar os JSONs e testar no mesmo navegador, resolução, versão do Grafana e dispositivo. Registrar GPU física ou renderização por software, tempo de abertura e descarte, FPS/frame time, draw calls, triângulos, geometrias/materiais e memória disponível pelo navegador. Repetir pelo menos três vezes e publicar mediana, ambiente e arquivo de cena.

Não há números publicados nesta fase: o benchmark ainda não foi executado em ambiente controlado. O limite de 500 objetos do serializer permanece. Níveis de detalhe, limite configurável de resolução/sombras, cache seguro por referência e otimização para GPU física seguem como trabalho futuro.
