# Bindings de dados

Cada binding identifica uma propriedade permitida (`position.*`, `rotation.*`, `scale.*`, `rotationSpeed`, `lineSpeed`, `temperature`, `color`, `opacity`, `visible`, `alarm`, `operatingState`, `label` e `material.emissiveIntensity`) e opcionalmente uma identidade PI (Data Source UID, servidor, tag, WebId e metadados públicos). Credenciais não são armazenadas. Transformações disponíveis no motor: direto, multiplicação, divisão, linear, clamp e mapeamento; as cenas JSON não aceitam código executável.

O adaptador normaliza número, string, boolean e nulo, com unidade, timestamp, qualidade, atualização e origem. O motor ignora amostras ausentes, nulas, inválidas, stale, error/no-data e Bad Quality. Qualidade indisponível é `unknown`, nunca presumida boa; ausência não vira zero. `onInvalid` aceita `stop` ou `hold`.

## Uso

1. Selecione um equipamento na hierarquia e escolha uma propriedade em **Vinculação de dados**.
2. Pesquise pelo nome/máscara e selecione um resultado do `PiPointSearch` existente. A busca usa o Data Source PI resolvido pelo plugin/Grafana e as permissões da sessão.
3. Para uma propriedade adicional, escolha outro destino e vincule outra tag. A UI substitui o binding anterior do mesmo destino; destinos diferentes podem compartilhar a mesma identidade de tag.
4. Selecione **Online** para valor atual e defina frequência (5–60 s), ou **Histórico** e um instante. O histórico consulta janela ao redor do instante e seleciona a amostra mais próxima; não anima replay.
5. Inspecione unidade, qualidade, timestamp e estado no inspetor. `unknown`, `bad`, ausência, amostra stale e erro não são exibidos como estado normal. Online nunca usa o simulador como fallback.
6. A opção **Etiquetas** mostra nome e até três bindings por equipamento sobre a cena; qualidade e timestamp ficam disponíveis no tooltip. Os overlays acompanham a câmera e saem de vista quando o objeto deixa o viewport.

Exemplo ilustrativo: motor: `rotationSpeed ← RPM` (fator para conversão em velocidade visual), `temperature ← temperatura`, `alarm ← estado digital` com mapeamento explícito; forno: `temperature ← temperatura`; chapa: `lineSpeed ← velocidade`. Esses exemplos não prescrevem limites ou unidades industriais.
# Bindings dos equipamentos

Os destinos são registrados por tipo em `EquipmentRegistry.ts` e filtrados no inspetor. Novos destinos incluem nível de líquido/material, vazão/direção/velocidade/visibilidade de fluxo, abertura de válvula, extensão de cilindro, velocidade de ventilador, pressão, corrente, vibração, peso de carga, posições de ponte e carro, altura de gancho, estado da torre e temperatura do material. A lista declarada é validada pelo schema e usa o mesmo BindingEngine e os mesmos serviços PI das fases anteriores.

O editor oferece transformações lineares, diretas, multiplicação, divisão, limites e política para dado inválido. Mapeamento de valores e comparação são suportados pelo contrato existente, mas ainda não têm todos os controles próprios de configuração visual. Strings de estado precisam ser explicitamente aceitas pelo destino; dados ruins, ausentes ou desatualizados não viram zero. Em tanques horizontais, o nível visual indica altura geométrica; não é conversão de nível em volume.
