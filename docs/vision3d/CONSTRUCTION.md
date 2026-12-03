# Ferramentas de construção 3D (Fase 4B)

## Inserir equipamento

Na biblioteca à esquerda, arraste um equipamento até o viewport. A prévia usa a geometria real com transparência, acompanha o cursor e informa XYZ em metros. O raycast considera o retângulo atual do canvas, inclusive redimensionamento e painéis recolhidos, e cruza o plano de trabalho horizontal mundial Y=0. Snap de posição é aplicado quando ativo. Solte para confirmar; Escape ou soltar fora cancela. A confirmação cria um único objeto e uma entrada no histórico. A prévia não salva objetos, bindings ou chamadas PI. Clique no equipamento para manter o fluxo simples de inserção existente.

O piso/plano ainda não é rotacionável. Equipamentos podem ter rotação e escala próprias, mas não há snap em superfícies arbitrárias nem prevenção geométrica de enterramento/colisão.

## Selecionar e transformar

Ative **Seleção por área** e arraste no canvas. São selecionados os equipamentos visíveis cujo centro da caixa delimitadora mundial, projetado na tela, cai dentro do retângulo. A regra não testa interseção dos limites nem profundidade: objetos parcialmente cobertos ou totalmente ocluídos ainda podem ser selecionados pelo centro projetado. Ctrl/Shift acrescenta os resultados. Objetos ocultos são ignorados. Objetos bloqueados podem ser selecionados, mas o gizmo não os transforma. Durante o gesto, a navegação orbital fica suspensa.

O gizmo permite mover, rotacionar e escalar em espaço global ou local. A transformação múltipla oferece pivô da seleção, individual, do grupo e customizado, com deslocamento relativo e prévia confirmável/cancelável em uma entrada de histórico. A UI da operação numérica mostra graus e converte para radianos; campos individuais preexistentes continuam documentados pelo valor persistido. Consulte `WORKPLANES.md`.

Inserção por drag and drop agora usa planos horizontal/vertical ou superfície de objeto, com prévia e ajuste da base geométrica. A verificação de sobreposição é AABB aproximada e só é aplicada à inserção nesta versão; não é validação física. Seleção por área oferece centro/interseção/contenção usando caixas projetadas, sem teste de oclusão por profundidade.

Snap de portas pode alinhar o equipamento movido durante a operação e mantém alinhamento e criação de conexão separados. Equipamentos bloqueados são excluídos dos candidatos de destino; a operação não move um terceiro equipamento.

Ainda não há escolha de pivô individual, pivô persistente de grupo, controles numéricos de transformação múltipla ou preview/commit para a edição numérica. Cada alteração numérica confirmada pelo campo é uma operação de histórico; o gesto contínuo do gizmo é agrupado em uma operação.

## Snap

Ative **Snap** para aplicar incrementos no gizmo e no drop. Posição aceita presets 0,05, 0,1, 0,25, 0,5, 1 e 5 m ou valor personalizado. Rotação aceita 5°, 15°, 30°, 45°, 90° ou valor personalizado, convertido internamente para radianos. Escala aceita presets 0,05, 0,1, 0,25, 0,5, 1 ou valor personalizado; limites seguros de escala permanecem 0,05–100. As preferências ficam em `localStorage`, não no documento da cena.

## Portas, alinhamento e distribuição

O snap de proximidade e o destaque automático de portas ainda não estão implementados. Para alinhar portas com validação de tipo/diâmetro, escolha as duas portas no painel **Conexões** e use **Pré-visualizar alinhamento**. Revise a posição e a rotação, confirme ou cancele. A operação existente não cria uma conexão automaticamente; ela continua sendo salva pelo comando Conectar portas. Tipos ou diâmetros incompatíveis mantêm os avisos/rejeições existentes.

Em **Alinhar/distribuir**, escolha X/Y/Z. Início, centro e fim alinham limites das caixas delimitadoras já considerando geometria, escala e rotação. O objeto primário serve de referência se fizer parte da seleção; caso contrário, o grupo de selecionados define o alvo. Distribuir centros espaça os centros entre os extremos. Distribuir limites usa o espaçamento configurável e mantém os extremos como âncoras. Para evitar deslocamento ambíguo, a distribuição é recusada quando há um objeto bloqueado no interior da sequência. Cada ação confirmada tem uma entrada no undo/redo.

## Clipboard e sequências

Ctrl+C ou **Copiar** guarda os objetos selecionados em memória da página; Ctrl+V ou **Colar** cria cópias deslocadas. Grupos ancestrais e conexões internas são copiados com IDs novos. A camada é preservada quando existe e está desbloqueada no destino; caso contrário, usa a primeira camada desbloqueada. Se o destino não tiver camada editável, a colagem é recusada. Vínculos PI ficam de fora por padrão. A opção **Copiar vínculos ao duplicar** também governa colagem e duplicação; habilite-a deliberadamente quando as novas máquinas puderem compartilhar tags.

**Duplicar sequência** usa a quantidade, eixo e espaçamento indicados. O total não pode exceder 500 equipamentos. A operação é atômica no documento e no histórico. Duplicar normal continua criando uma cópia no eixo X.

Não há acesso ao clipboard do sistema, leitura de JSON externo ou execução de conteúdo copiado.

## Navegação do painel esquerdo

O painel esquerdo oferece abas Biblioteca, Cena e Camadas. A aba selecionada permanece como estado do componente, e os conteúdos são ocultados sem destruir os controles. O recolhimento do painel não afeta a navegação global de módulos do Aperam Visualization.
