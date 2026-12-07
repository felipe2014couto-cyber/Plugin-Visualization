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

## Limites deste incremento

Este é o primeiro incremento de modelagem da Fase 5B. Um modelo aplicado funciona como um objeto editável pelo editor visual; seus subgrupos não têm seleção individual no inspetor ainda. A categoria de biblioteca Personalizados, salvar/versionar componentes para inserção posterior, parâmetros editáveis e animações por cor/visibilidade/trajetória ficam para incrementos seguintes. Formas extrudadas e de revolução são descritores limitados; malhas por vértices/índices ainda não estão habilitadas.

O modo **Construir cena** adiciona o resultado validado à cena atual. A criação de uma cena vazia é feita pela ação já existente **Nova cena**; substituir uma cena não é automático.
