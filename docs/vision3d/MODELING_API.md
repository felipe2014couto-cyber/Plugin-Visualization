# Programação de modelos 3D — incremento inicial da Fase 5B

Este incremento permite gerar um modelo declarativo em uma execução QuickJS, visualizar uma prévia no canvas e aplicar a descrição validada à cena. O código salvo continua sendo rascunho inerte: abrir, importar ou exportar uma cena não executa JavaScript.

## Fluxo

1. Abra uma cena vazia com **Nova cena** ou mantenha a cena atual.
2. Abra **Visão 3D → Código** e selecione **Construir cena**. Esse modo troca para JavaScript controlado.
3. Crie grupos, materiais, malhas e animações usando `model.*`.
4. Pressione **Executar** para gerar uma prévia. O modelo só aparece no documento depois de **Aplicar à cena**.
5. **Descartar** remove a prévia sem tocar na cena anterior. Aplicar cria um objeto de cena selecionável, transformável, duplicável, agrupável e serializável pelo editor visual.

A aplicação é transacional: o host valida a descrição inteira antes de criar a prévia ou alterar o documento. Um erro, timeout, limite excedido ou cancelamento não incorpora objetos parciais.

## API disponível

```js
model.scene("Braço robótico procedural");
const aço = model.material({ color: "#718797", metalness: 0.82, roughness: 0.28 });
const base = model.group("Base", { position: { x: 0, y: 0.12, z: 0 } });
model.cylinder({ parent: base, name: "Base circular", radiusTop: 0.72, radiusBottom: 0.82, height: 0.24, material: aço });
```

`model.group(name, options)` cria um grupo e devolve seu ID. `options.parent` pode apontar para outro grupo criado anteriormente. Grupos aceitam `position`, `rotation`, `scale` e `visible`.

`model.material(options)` aceita `color` (`#RRGGBB`), `metalness` (`0..1`), `roughness` (`0..1`), `opacity` (`0.05..1`), `emissive` (`#RRGGBB`) e `emissiveIntensity` (`0..8`). A cor padrão é cinza metálico; metalness, roughness e opacity têm padrões seguros.

As primitivas têm a forma `model.tipo(options)`. Todas aceitam `name`, `parent`, `position`, `rotation`, `scale`, `visible` e `material`:

| Primitiva | Dimensões adicionais |
| --- | --- |
| `box` | `width`, `height`, `depth` |
| `cylinder` | `radiusTop`, `radiusBottom`, `height` |
| `cone` | `radius`, `height` |
| `sphere`, `hemisphere`, `circle` | `radius` |
| `torus`, `ring` | `radius`, `tube` |
| `capsule` | `radius`, `height` |
| `plane` | `width`, `height` |
| `tube` | `points: [{x,y,z}, ...]`, `radius` |
| `line` | `points: [{x,y,z}, ...]` |
| `polygon` | `points: [{x,y,z}, ...]` |
| `extrude` | `points: [{x,y,z}, ...]`, `depth` |
| `revolve` | perfil em `points: [{x,y,z}, ...]`; `x` é o raio e `y` a altura |

Geometrias tesselladas aceitam `segments` e `radialSegments` de 3 a 64, quando aplicável. Dimensões são unidades visuais da cena. `position` está em unidades de cena; `rotation` usa radianos nos eixos X/Y/Z; escala deve ser positiva e não menor que 0,01.

Grupos aceitam uma animação declarativa, atribuída uma vez:

```js
model.animate(base, {
  property: "rotation", axis: "y", from: -0.45, to: 0.45,
  duration: 5000, repeat: "yoyo"
});
```

`property` pode ser `position`, `rotation` ou `scale`; eixo X/Y/Z; `duration` entre 250 ms e 60 s; `repeat` é `none`, `loop` ou `yoyo`. A animação é executada pelo SceneEngine. Não há loop JavaScript persistente.

O menu do editor inclui cinco exemplos executáveis como rascunhos inertes: **Braço robótico**, **Empilhadeira**, **Robô móvel de inspeção**, **Laminador industrial** e **Planta industrial completa**. Todos geram grupos, materiais e geometrias por `model.*`; os três mecanismos incluem animações declarativas. Os exemplos foram adicionados neste incremento; a homologação de cada fluxo completo no Chromium/Grafana continua pendente.

## Orçamentos e segurança

- Até 256 nós, dos quais no máximo 64 grupos.
- Hierarquia até 12 níveis, 16 animações, 64 materiais distintos, 50.000 vértices estimados e 25.000 triângulos estimados.
- Geometrias tesselladas limitadas a 64 segmentos; tubulações/curvas limitadas a 128 pontos.
- Descrição serializada até 128.000 caracteres.
- Mantêm-se os limites do QuickJS existentes: código-fonte 32.000 caracteres, memória 12 MiB, pilha 512 KiB, execução 4 s e watchdog externo do painel.
- O código não recebe Three.js, shaders, DOM, rede, storage, Grafana, datasource, PI ou credenciais. O host converte somente descritores allowlisted em geometrias Three.js.
- `SharedResourceCache` e `ResourceManager` compartilham e liberam geometrias e materiais. A prévia mantém referências temporárias e as libera ao descartar, aplicar, trocar de cena ou desmontar o motor.

## Biblioteca e edição visual disponíveis

Um modelo aplicado pode ser selecionado no canvas e na hierarquia. A hierarquia de subpartes expõe seleção individual; o canvas também seleciona o nó atingido. O inspetor permite editar nome, visibilidade, bloqueio, posição/rotação/escala locais, dimensões presentes no descritor, cor, opacity, metalness, roughness e emissividade. Os campos são limitados pelo schema e confirmados no histórico ao sair do campo. O gizmo se anexa ao nó selecionado e altera sua transformação local; grupos mantêm as partes filhas sob sua hierarquia. Pivôs explícitos distintos da origem local e dimensões de geometria dependentes de pontos ainda não estão disponíveis.

Componentes personalizados podem ser salvos a partir da seleção, classificados, duplicados, versionados, exportados/importados e inseridos por clique ou arraste. A biblioteca gera miniaturas vetoriais diretamente dos descritores declarativos, sem renderer WebGL persistente; a miniatura muda junto com a definição.

No inspetor de uma malha, **＋ Parâmetro** declara um parâmetro numérico para uma dimensão suportada ou de cor para o material. A definição armazena ID, nome, tipo, valor padrão, limites, unidade, descrição e alvo declarativo (nó/propriedade). Os campos aparecem como parâmetros da instância selecionada; cada instância é um clone profundo e as edições alteram apenas sua descrição de geometria/material. Nenhum JavaScript é reexecutado. O primeiro editor solicita nome, limites, unidade e descrição por prompts do navegador.

Em uma subparte, **＋ Adicionar porta nesta subparte** define ID estável, nome, tipo (`fluid`, `shaft`, `material`, `load`), posição/direção locais e diâmetro opcional. As portas ficam vinculadas ao nó e acompanham sua hierarquia. Podem ser selecionadas nos controles existentes de conexão e tubulação, validadas pela compatibilidade de tipo/diâmetro e usadas pelo snap fluido. Conexões permanecem visuais, sem propagação física ou comandos industriais.

Animações declarativas de grupos são armazenadas e executadas pelo SceneEngine; o inspetor permite editar propriedade, eixo, limites, duração e repetição, além de pausar/testar pela simulação.

Formas extrudadas e de revolução são descritores limitados; malhas por vértices/índices não estão habilitadas. A documentação de armazenamento está em [PERSISTENCE.md](PERSISTENCE.md); a Fase 5B ainda requer homologação integrada e os itens pendentes descritos no [roadmap](ROADMAP.md).

O modo **Construir cena** adiciona o resultado validado à cena atual. A criação de uma cena vazia é feita pela ação já existente **Nova cena**; substituir uma cena não é automático.
