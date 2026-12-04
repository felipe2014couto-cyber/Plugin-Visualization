# API declarativa 3D v1

A aba JavaScript aceita um documento JSON; o nome da aba é mantido por continuidade do editor. O runtime não interpreta JavaScript.

```json
{
  "version": 1,
  "commands": [
    { "op": "set", "id": "motor-01", "property": "color", "value": "#22c55e" },
    { "op": "animate", "id": "motor-01", "property": "rotation", "to": { "x": 0, "y": 6.28, "z": 0 }, "durationMs": 2500 },
    { "op": "log", "message": "Demonstração fictícia" }
  ]
}
```

Comandos permitidos:

| Operação | Propriedade | Valor |
| --- | --- | --- |
| `set` | `name` | texto não vazio, até 160 caracteres |
| `set` | `color` | hexadecimal `#RRGGBB` |
| `set` | `visible` | booleano |
| `set` | `position`, `rotation`, `scale` | `{x, y, z}` finitos dentro dos limites documentados |
| `animate` | `position`, `rotation`, `scale` | destino vetorial e `durationMs` entre 100 e 10.000 |
| `inspect` | — | `id` atual; registra resumo autorizado sem bindings/dados privados |
| `log` | — | `message` até 160 caracteres |

IDs precisam apontar para objetos atuais da cena. Campos desconhecidos são recusados. Documento: 32.000 caracteres; no máximo 50 comandos e três animações. Alterações são transitórias e removidas por Parar, fechar, navegação para outro módulo e confirmação de edição da cena.

Não há API `scene.*` JavaScript, referência mutável de documento/Three.js, dados PI, subscriptions, HTML/CSS executável, persistência ou escrita de tags. `inspect` retorna apenas identidade/tipo, transformações e propriedades visuais do objeto.
