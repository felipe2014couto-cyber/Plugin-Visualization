# Bindings de dados

Cada binding identifica um campo pelo nome e seleciona uma propriedade permitida: `rotationSpeed`, `temperature`, `lineSpeed` ou `alarm`. Conversão numérica é linear (`valor × factor + offset`); não existe avaliador de expressão nem `eval`.

O adaptador normaliza número, string, boolean e nulo, com unidade, timestamp, qualidade, atualização e origem. O motor ignora amostras ausentes, nulas, inválidas, stale, error/no-data e Bad Quality. Qualidade indisponível é `unknown`, nunca presumida boa; ausência não vira zero. `onInvalid` aceita `stop` ou `hold`.

Na fase 1, “Velocidade”, “Temperatura” e “Alarme” vêm do simulador local e são apresentados como fictícios. Não existe consulta ao PIMS. A adaptação futura deverá consumir DataFrames/serviços do plugin e respeitar o intervalo de tempo do Grafana sem iniciar chamadas no loop de renderização.
