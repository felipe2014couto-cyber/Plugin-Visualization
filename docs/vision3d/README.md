# Visão 3D

Fundação experimental para editar e visualizar cenas industriais 3D dentro do PIMS Vision. A primeira versão usa Three.js carregado sob demanda, geometria procedural e um contrato de cena JSON versionado.

> **MODO SIMULAÇÃO — DADOS FICTÍCIOS.** Os valores desta demonstração são locais e não representam uma instalação ou processo real.

## Abrir e usar

1. Abra o plugin Visualization no Grafana.
2. Selecione **Visão 3D** na barra lateral.
3. **Nova cena** abre um cenário vazio; use a biblioteca para inserir equipamentos e a hierarquia para selecionar. A linha demonstrativa abre por padrão.
4. Edite nome, cor, posição, rotação e escala no inspetor; use os controles no cenário para transformar objetos.
5. Exporte/importa cenas em JSON. **Salvar local** grava uma cópia no `localStorage` deste navegador.

A demonstração “Linha Industrial 3D — Demonstração” abre por padrão. Câmera orbital: arraste com o botão esquerdo; zoom: roda; pan: arraste com o botão direito. Nenhuma ação desta fase escreve em tags nem chama PI, PLC ou serviço externo.

## Documentação

- [Arquitetura](ARCHITECTURE.md)
- [Desenvolvimento e testes](DEVELOPMENT.md)
- [Biblioteca de equipamentos](EQUIPMENT_LIBRARY.md)
- [Bindings e qualidade de dados](DATA_BINDINGS.md)
- [Segurança e limites](SECURITY.md)
- [Roadmap](ROADMAP.md)
