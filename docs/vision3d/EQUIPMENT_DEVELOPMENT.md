# Desenvolver equipamentos da Visão 3D

## Registro e geometria

O catálogo fica em `src/vision3d/equipment/EquipmentRegistry.ts`. Cada `EquipmentDefinition` declara o identificador serializado, nome, categoria, descrição, cor, família geométrica, propriedades com limites e valor inicial, bindings, animações e portas. A biblioteca e o inspetor leem esse registro; `SceneSerializer` valida tipos, propriedades e limites pelo mesmo registro.

Para adicionar um tipo, declare-o em `EquipmentType`, registre a definição e implemente a geometria procedural da família em `EquipmentFactory.ts`. Use nomes estáveis nos componentes (`pump-shaft`, `tank-liquid`, etc.) para comportamentos incrementais. Não altere objetos/recursos de outras instâncias: cada montagem cria suas próprias geometrias e materiais, pois a remoção descarta recursos da instância.

Dimensões e limites deste catálogo são ilustrativos. Os campos de geometria são proporções visuais e não substituem desenhos ou especificações do fabricante. Parâmetros precisam ser finitos e respeitar os limites cadastrados; o importador rejeita chaves desconhecidas, objetos inválidos e valores fora da faixa.

## Propriedades, bindings e comportamentos

Registre propriedades animáveis na definição do equipamento. O editor usa essa lista para limitar destinos do BindingEngine. Valores passam pelo contrato `SceneBinding`, pela normalização PI e pelas operações declarativas já existentes; não use caminhos arbitrários, `eval`, callbacks carregados de JSON ou consultas no loop WebGL.

Comportamentos visuais ficam em funções determinísticas de `EquipmentFactory.ts`, chamadas pelo frame incremental da cena. São ilustrações, não modelos físicos. Dados ausentes, ruins ou desatualizados mantêm a política `hold`/`stop`; nível indisponível não é desenhado como um tanque cheio ou vazio.

## Portas

Declare portas locais com `id`, posição, direção, tipo e diâmetro opcional. Elas são mostradas como marcadores durante a edição e ocultadas no modo de visualização. Esta fase não salva conexões nem alinha portas automaticamente; isso permanece na Fase 4.

## Testes

Adicione testes de registro, construção procedural, serialização e descarte. Execute `npx jest src/vision3d --runInBand --no-coverage`, `npm run typecheck`, lint focado e builds. Dois equipamentos precisam manter geometrias e materiais isolados após edição ou exclusão de um deles.
