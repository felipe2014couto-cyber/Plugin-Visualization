# Desempenho e medições

O motor atual usa um loop de renderização Three.js e atualizações incrementais. InstancedMesh é usado onde há repetição visual local (como rolos, aletas e parafusos); não existe cache global de geometrias compartilhadas porque `ResourceManager` descarta os recursos na remoção de cada equipamento.

O rodapé do editor mostra FPS médio da janela, frame time médio, objetos, draw calls, triângulos e contagens de geometrias/materiais. Em navegadores que expõem `performance.memory`, também mostra heap JavaScript; esse valor não é memória total do processo/GPU. O motor mede o tempo até o primeiro frame. CPU e tempo de desmontagem ainda precisam de medição externa controlada.

## Benchmark reproduzível pendente

Construir cenas com 25, 50, 100, 250 e 500 objetos usando o mesmo equipamento repetido, exportar os JSONs e testar no mesmo navegador, resolução, versão do Grafana e dispositivo. Registrar GPU física, virtual ou renderização por software, tempo de abertura e descarte, FPS/frame time, draw calls, triângulos, geometrias/materiais, memória e CPU do processo observáveis. Repetir pelo menos três vezes e publicar mediana, ambiente e arquivo de cena.

Não há resultados válidos de 25–500 objetos: não foi possível abrir a sessão autenticada do navegador nem identificar o renderer WebGL ou medir o processo. A captura fornecida pela usuária mostra uma cena demonstrativa com 11 equipamentos, 60 FPS e 58 draw calls; isso é somente uma observação pontual da tela, não um benchmark reproduzível. Frame time, percentis, triângulos, geometrias/materiais, heap, CPU, memória, carregamento e desmontagem não foram informados nessa captura. A GPU VMware SVGA não permite inferir aceleração gráfica efetiva sem consultar o renderer do navegador.

Para homologar, usar a mesma versão Grafana/navegador, resolução e cena base, aguardar estabilização, coletar ao menos três rodadas por tamanho (25, 50, 100, 250 e 500), registrar mediana e percentis e repetir ciclos de abertura/fechamento. Registrar renderer via `WEBGL_debug_renderer_info` quando exposto, versão do navegador, heap quando suportado e CPU/memória do processo pelo monitor do sistema. Não misturar o valor isolado da captura com essas medições. Os dados seguem pendentes; não há resultados inventados. O limite de 500 objetos do serializer permanece.

## Auditoria do pacote

O diretório local contém 91 SVGs e o catálogo local declara os símbolos correspondentes; não foi detectada duplicidade byte a byte entre arquivos. Alguns SVGs individuais têm cerca de 2,3 MB. Eles são recursos do catálogo usado pela biblioteca de símbolos dos displays, portanto não foram removidos. O bundle principal reportado pelo último build foi cerca de 1,01 MiB e o painel público 404 KiB. A Visão 3D carrega o `SceneEngine` por importação dinâmica; não há evidência aqui de que ele seja carregado antecipadamente pelos displays 2D. A cópia de 116 MiB no pacote instalado inclui esses SVGs e deve ser medida com compressão/servidor real antes de recomendar alteração. Nenhum recurso foi removido sem prova de que não é usado.
