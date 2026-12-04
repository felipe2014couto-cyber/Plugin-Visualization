# Exemplos de programação 3D

Todos são dados fictícios. Carregar um exemplo apenas altera o rascunho; revise e clique **Executar** no modo Simulação.

## Motor

```js
const motor = scene.getObjects().find((object) => object.type === "motor");
if (motor) {
  scene.setColor(motor.id, "#22c55e");
  scene.animate(motor.id, { property: "rotation", axis: "y", from: 0, to: 360, duration: 2500 });
  console.log(`Motor demonstrativo: ${motor.name}`);
}
```

## Tanque com condição fictícia

```js
const tank = scene.getObjects().find((object) => object.type.includes("Tank"));
const simulatedLevel = 65;
if (tank && simulatedLevel > 50) {
  scene.setColor(tank.id, "#38bdf8");
  scene.setOpacity(tank.id, 0.85);
} else if (tank) {
  scene.setColor(tank.id, "#f59e0b");
}
```

## Rolos

```js
const rollers = scene.getObjects().filter((object) => object.type === "roller").slice(0, 3);
for (let index = 0; index < rollers.length; index += 1) {
  scene.animate(rollers[index].id, { property: "rotation", axis: "x", from: 0, to: 360, duration: 3000 + index * 200 });
}
```

## Demonstração do watchdog

```js
while (true) {}
```

Execute somente para confirmar que o watchdog encerra o Worker. O botão **Parar** também o termina. Esta página não reivindica aprovação do teste Chromium enquanto a execução integrada não tiver sido rodada.
