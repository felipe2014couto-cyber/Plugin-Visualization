# Visão 3D

Editor experimental de cenas industriais 3D dentro do PIMS Vision. Usa Three.js sob demanda, geometria procedural e contrato JSON versionado.

> **MODO SIMULAÇÃO — DADOS FICTÍCIOS.** Os valores desta demonstração são locais e não representam uma instalação ou processo real.

## Abrir e usar

1. Abra o plugin Visualization no Grafana.
2. Selecione **Visão 3D** na barra lateral.
3. **Nova cena** abre um cenário vazio; use a biblioteca para inserir equipamentos e a hierarquia para selecionar. A linha demonstrativa abre por padrão.
4. Edite nome, cor, posição, rotação e escala no inspetor; use os controles no cenário para transformar objetos.
5. Escolha **Simulação**, **Online** ou **Histórico** na barra superior. Online e Histórico consultam o Data Source PI padrão configurado no Grafana através dos serviços atuais do plugin, em modo somente leitura.
6. No inspetor, escolha a propriedade de destino em **Vinculação de dados**, pesquise uma tag PI, confira nome/unidade e selecione o resultado. Uma mesma tag pode alimentar vários equipamentos; as consultas atuais são agrupadas pelo serviço PI existente.
7. O botão global **Salvar** grava o documento de display e o projeto 3D no dashboard Grafana atual. **Salvar local** é recuperação auxiliar deste navegador; importação/exportação JSON continuam disponíveis.

A demonstração “Linha Industrial 3D — Demonstração” abre por padrão. Simulação usa somente dados fictícios e nunca é fallback de Online. Online mostra indisponibilidade quando não há resposta. Histórico consulta o valor mais próximo do instante escolhido, sem replay animado. Câmera orbital: arraste com o botão esquerdo; zoom: roda; pan: botão direito. Nenhuma ação escreve tags nem envia comandos a PLC.

O seletor **Cenário demonstrativo** abre linha de aço, sistema hidráulico, refrigeração e movimentação industrial. A biblioteca agora lista 30 tipos procedurais e permite pesquisar, filtrar por categoria e favoritar no navegador. As dimensões permanecem ilustrativas. Portas de conexão aparecem durante a edição, sem snap ou conexões persistentes.

Bindings podem definir fator, offset, limites, mapeamento explícito de estados digitais e política `stop`/`hold`. Strings digitais não são convertidas automaticamente para números. Dados sem informação de qualidade são identificados como desconhecidos; ausências e erros não viram zero.

**Etiquetas** liga/desliga overlays HTML dos equipamentos. Eles acompanham a câmera, ocultam-se quando o ponto projetado sai do viewport e exibem até três tags vinculadas com unidade/qualidade no tooltip. Posição é atualizada a 10 Hz; o DOM não é recriado no loop WebGL.

## Documentação

- [Arquitetura](ARCHITECTURE.md)
- [Desenvolvimento e testes](DEVELOPMENT.md)
- [Configuração e recuperação do ambiente](ENVIRONMENT_SETUP.md)
- [Biblioteca de equipamentos](EQUIPMENT_LIBRARY.md)
- [Persistência dos projetos](PERSISTENCE.md)
- [Desenvolvimento de equipamentos](EQUIPMENT_DEVELOPMENT.md)
- [Cenários demonstrativos](SCENE_EXAMPLES.md)
- [Desempenho](PERFORMANCE.md)
- [Ferramentas de construção 3D](CONSTRUCTION.md)
- [Atalhos](SHORTCUTS.md)
- [Portas de conexão](CONNECTIONS.md)
- [Bindings e qualidade de dados](DATA_BINDINGS.md)
- [Segurança e limites](SECURITY.md)
- [Roadmap](ROADMAP.md)
