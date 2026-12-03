# Navegação entre módulos e Visão 3D

## App principal

A navegação principal do Aperam Visualization fica em um rail separado do painel de assets. Os módulos Visualization, Mini-Sheets, Consulta SQL Oracle, Programming, Visão 3D e PiChat mantêm seus botões e `data-testid`. O painel de assets tradicional pode ser ocultado ao abrir 3D sem retirar o rail global.

Workspaces carregados continuam montados ao alternar o módulo. A navegação não usa reload. O botão global Programming abre o módulo mantendo o documento atual; novo documento é uma ação própria do editor.

## Visão 3D

Editor visual, Programação 3D e Visualização são modos distintos dos modos de dados Simulação, Online e Histórico. Biblioteca, Cena e Camadas são abas do painel esquerdo. Após a primeira abertura, o editor de código fica montado quando oculto e preserva o rascunho em memória.

Quando a Visão 3D fica inativa, o polling e atualizações visuais são interrompidos e o render loop é suspenso. Ao retornar, renderer/câmera são redimensionados. O contexto WebGL permanece associado ao editor montado.

O rail global é ocultado em apresentação/kiosk. A preferência de etiquetas é local à sessão e começa em Somente seleção. Diagnósticos detalhados são recolhidos por padrão.

## Limitações atuais

O redesign visual permanece parcial: a faixa principal ainda contém várias ações, larguras ainda usam controles deslizantes, e a biblioteca não está organizada em grade. Validar aparência em navegador e Grafana antes de declarar homologação visual.
