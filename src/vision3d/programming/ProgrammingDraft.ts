import type { SceneProgrammingDraft } from '../scene/SceneDocument';

export const DEFAULT_PROGRAMMING_DRAFT: SceneProgrammingDraft = {
  version: 1,
  apiVersion: 1,
  mode: 'declarative',
  constructionMode: 'existing',
  html: '<section class="card">\n  <strong>Componente 3D</strong>\n  <span>Rascunho local</span>\n</section>',
  css: '.card {\n  display: grid;\n  gap: 8px;\n  padding: 16px;\n  color: #e8f1f7;\n  background: #1c2b36;\n  border-radius: 8px;\n}',
  javascript: 'const motor = scene.getObjects().find((object) => object.type === "motor");\nif (motor) {\n  scene.setColor(motor.id, "#22c55e");\n  console.log(`Demonstração: ${motor.name}`);\n}',
  declarative: '{\n  "version": 1,\n  "commands": []\n}',
};
