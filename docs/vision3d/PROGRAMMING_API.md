# API da programação 3D

## JSON declarativo v1

```json
{"version":1,"commands":[
  {"op":"set","id":"motor-01","property":"color","value":"#22c55e"},
  {"op":"animate","id":"motor-01","property":"rotation","to":{"x":0,"y":6.28,"z":0},"durationMs":2500},
  {"op":"log","message":"Demonstração fictícia"}
]}
```

Operações: `inspect`, `log`, `set` para `name`, `label`, `color`, `opacity`, `visible`, `position`, `rotation`, `scale`, e `animate` para posição/rotação/escala. IDs devem existir na cena; chaves desconhecidas são recusadas. Limites: 32.000 caracteres, 50 comandos, três animações de 100 a 10.000 ms, textos de até 160 caracteres, posição até 10.000, rotação até 200π radianos e escala entre 0,05 e 100.

## JavaScript controlado, API v1

O interpretador recebe `scene` e `console` congelados e snapshots dos equipamentos (máximo de 500):

- `scene.getObjects()` e `scene.getObject(id)` — snapshots visuais sem bindings.
- `scene.setName(id, text)`, `scene.setLabel(id, text)`.
- `scene.setColor(id, "#RRGGBB")`, `scene.setOpacity(id, 0..1)`, `scene.setVisible(id, boolean)`.
- `scene.setPosition/Rotation/Scale(id, {x,y,z})`.
- `scene.animate(id, {property, axis, from, to, duration})` — animações finitas; ângulos em graus para rotação.
- `console.log/warn/error(...)` — valores primitivos limitados; objetos são redigidos como `[valor]`.

Cada setter cria comandos allowlisted e temporários. A host revalida o lote pela DSL antes do SceneEngine aplicar overrides. Nenhum objeto Three.js, documento mutável ou chamada genérica de host é entregue.

QuickJS dá suporte a variáveis, funções, arrays, objetos simples, strings template, matemática, condições e laços. O botão **Validar** confere sintaxe sem executar o programa. Módulos/imports, DOM, Grafana, rede, armazenamento do navegador, PI e escrita não fazem parte do ambiente.
