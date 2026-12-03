# Navegação entre módulos e Visão 3D

## App principal

A navegação principal do Aperam Visualization fica em um rail separado do painel de assets. Os módulos Visualization, Mini-Sheets, Consulta SQL Oracle, Programming, Visão 3D e PiChat mantêm seus botões e `data-testid`. O painel de assets tradicional pode ser ocultado ao abrir 3D sem retirar o rail global.

Workspaces carregados continuam montados ao alternar o módulo. A navegação não usa reload. O botão global Programming abre o módulo mantendo o documento atual; novo documento é uma ação própria do editor.

## Visão 3D

Editor visual, Programação 3D e Visualização são modos distintos dos modos de dados Simulação, Online e Histórico. Biblioteca, Cena e Camadas são abas do painel esquerdo. Após a primeira abertura, o editor de código fica montado quando oculto e preserva o rascunho em memória.

Quando a Visão 3D fica inativa, o polling e atualizações visuais são interrompidos e o render loop é suspenso. Ao retornar, renderer/câmera são redimensionados. O contexto WebGL permanece associado ao editor montado.

O rail global é ocultado em apresentação/kiosk. A preferência de etiquetas é local à sessão e começa em Somente seleção. Diagnósticos detalhados são recolhidos por padrão.

O editor visual organiza as ações em menus compactos (Arquivo, Editar, Inserir, Transformar, Conexões, Câmera e Ambiente). As ferramentas de edição ficam em um rail vertical no canvas, com controles contextuais para a ferramenta ativa. A biblioteca usa miniaturas em grade, e os painéis laterais podem ser redimensionados por divisores ou recolhidos; larguras são persistidas localmente. O inspetor recolhe propriedades avançadas e abre por contexto de seleção, conexões ou tubulação.

## Limitações atuais

O layout foi implementado, mas a homologação visual nas cinco resoluções e nos dois temas ainda depende de uma sessão autenticada no Grafana. O servidor local responde com redirecionamento para `/login`; as capturas finais e a inspeção de interação no navegador autenticado permanecem pendentes.
