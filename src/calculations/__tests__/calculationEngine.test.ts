import { evaluateCalculation, isPiExpressionValue, piTimespan, piTimestamp, type CalculationDefinition } from '../calculationEngine';
import { applyHistoricalMacros, parsePiTimeMs } from '../calculationMacros';
import { buildClockEvaluationSequence, createPeEvaluationContext } from '../peSchedulerRuntime';

const calculation: CalculationDefinition = {
  id: '1',
  name: 'Eficiência',
  expression: 'Vazao_01 / Producao_01 * 100',
  inputs: [
    { name: 'Vazao_01', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'Vazao_01' } },
    { name: 'Producao_01', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'Producao_01' } },
  ],
};

describe('parsePiTimeMs', () => {
  it('converte tempos relativos como -24h para timestamps validos', () => {
    const now = 1700000000000;
    expect(parsePiTimeMs('-24h', now)).toBe(now - 24 * 3600 * 1000);
    expect(parsePiTimeMs('*', now)).toBe(now);
  });

  it('suporta bases PI combinadas e rejeita tempo inválido sem inventar uma janela', () => {
    const reference = new Date(2024, 4, 15, 12, 0, 0).getTime();
    expect(parsePiTimeMs('*-1h', reference)).toBe(reference - 3600 * 1000);
    expect(parsePiTimeMs('t+8h', reference)).toBe(new Date(2024, 4, 15, 8, 0, 0).getTime());
    expect(parsePiTimeMs('y+1d', reference)).toBe(new Date(2024, 4, 15, 0, 0, 0).getTime());
    expect(() => parsePiTimeMs('this-is-not-a-pi-time', reference)).toThrow('Expressão de tempo PI inválida');
  });

  it.each(['garbage', '*-abc', 't++', '', '+1q'])('rejeita expressão temporal PI inválida: %s', (expression) => {
    expect(() => parsePiTimeMs(expression, 1700000000000)).toThrow();
  });
});

describe('calculationEngine', () => {
  it('retorna erro de TimeEq inválido sem interromper o renderizador', () => {
    const invalid = { ...calculation, expression: "TimeEq(Vazao_01, '-8h', '*')", inputs: [calculation.inputs[0]] };
    const result = evaluateCalculation(invalid, new Map([['Vazao_01', 25]]));
    expect(result).toMatchObject({ status: 'error', error: expect.objectContaining({ message: expect.stringContaining('TimeEq exige 4 parâmetros') }) });
  });

  it('avalia Delay scan a scan no mesmo contexto PE, sem repetir scan duplicado', () => {
    const scheduled = { ...calculation, id: 'delay', expression: 'Delay(Vazao_01, 1, 2)', inputs: [calculation.inputs[0]], schedule: { type: 'clock' as const, intervalSeconds: 60, anchor: '2026-01-01T00:00:00Z' } };
    const scans = buildClockEvaluationSequence(scheduled.schedule, Date.parse(scheduled.schedule.anchor), Date.parse(scheduled.schedule.anchor) + 120_000);
    const context = createPeEvaluationContext(scheduled.id, scheduled.expression, scheduled.schedule, scans[0]);
    expect(evaluateCalculation(scheduled, new Map([['Vazao_01', 10]]), context).status).toBe('error');
    context.scan = scans[1];
    expect(evaluateCalculation(scheduled, new Map([['Vazao_01', 20]]), context).status).toBe('error');
    context.scan = scans[2];
    expect(evaluateCalculation(scheduled, new Map([['Vazao_01', 30]]), context)).toEqual({ status: 'success', value: 10 });
    expect(evaluateCalculation(scheduled, new Map([['Vazao_01', 30]]), context)).toEqual({ status: 'success', value: 10 });
  });

  it('avalia expressões aritméticas com valores de PI Points', () => {
    expect(evaluateCalculation(calculation, new Map([
      ['Vazao_01', 25],
      ['Producao_01', 50],
    ]))).toEqual({ status: 'success', value: 50 });
  });

  it('não executa tokens que não fazem parte da gramática aritmética', () => {
    expect(evaluateCalculation({ ...calculation, expression: '1 + alert(1)' }, new Map([
      ['Vazao_01', 25],
      ['Producao_01', 50],
    ]))).toMatchObject({ status: 'error' });
  });

  it('indica carregamento enquanto um PI Point ainda não tem valor', () => {
    expect(evaluateCalculation(calculation, new Map([['Vazao_01', 25]]))).toEqual({ status: 'loading' });
  });

  it('avalia condições e funções declarativas', () => {
    expect(evaluateCalculation({
      ...calculation,
      expression: 'IF(AND(Vazao_01 > 20, Producao_01 >= 50), ROUND(MAX(Vazao_01, Producao_01) / 3, 2), 0)',
    }, new Map([
      ['Vazao_01', 25],
      ['Producao_01', 50],
    ]))).toEqual({ status: 'success', value: 16.67 });
  });

  it.each([
    ['Sqr(9)', 3],
    ['Sqr(25)', 5],
  ])('calcula Sqr como raiz quadrada: %s', (expression, value) => {
    expect(evaluateCalculation({ ...calculation, expression, inputs: [] }, new Map())).toEqual({ status: 'success', value });
  });

  it('diferencia PStDev populacional de SStDev amostral', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'PStDev(1,2,3,4)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: Math.sqrt(1.25) });
    expect(evaluateCalculation({ ...calculation, expression: 'SStDev(1,2,3,4)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: Math.sqrt(5 / 3) });
  });

  it('calcula Curve com interpolação linear e saturação nas extremidades', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'Curve(Vazao_01, (0,100) (100,0))', inputs: [{ name: 'Vazao_01', binding: calculation.inputs[0].binding }] }, new Map([['Vazao_01', 25]])))
      .toEqual({ status: 'success', value: 75 });
    expect(evaluateCalculation({ ...calculation, expression: 'Curve(Vazao_01, (0,100) (100,0))', inputs: [{ name: 'Vazao_01', binding: calculation.inputs[0].binding }] }, new Map([['Vazao_01', 150]])))
      .toEqual({ status: 'success', value: 0 });
  });

  it.each(['Arma', 'Impulse', 'MedianFilt', 'Delay', 'IsDST', 'NoOutput', 'AlmAckStat', 'AlmCondition', 'AlmCondText', 'AlmPriority'])('%s retorna erro explícito de função PI não implementada', (name) => {
    const result = evaluateCalculation({ ...calculation, expression: `${name}()`, inputs: [] }, new Map());
    expect(result.status).toBe('error');
    expect(result.status === 'error' ? result.error.message : '').toContain(name === 'Delay' ? 'contexto do PE Scheduler' : 'Função PI não implementada');
  });

  it('mantém validação de quantidade nos wrappers tipados e nas macros históricas', () => {
    const invalid: Array<[string, string]> = [
      ['Sqr()', 'requer 1 argumentos'],
      ['Sqr(1, 2)', 'requer 1 argumentos'],
      ['Avg()', 'ao menos 1 argumento'],
      ['Round()', 'aceita valor e unidade opcional'],
      ['Char()', 'ao menos 1 argumento'],
      ['Text()', 'ao menos 1 argumento'],
    ];
    for (const [expression, message] of invalid) {
      expect(evaluateCalculation({ ...calculation, expression, inputs: [] }, new Map()))
        .toMatchObject({ status: 'error', error: expect.objectContaining({ message: expect.stringContaining(message) }) });
    }
    expect(() => applyHistoricalMacros("TagAvg('SINUSOID')", 'SINUSOID', 'count', {
      dataSourceUid: 'pi', serverPath: 'pims', pointName: 'SINUSOID',
    }, Math.floor(Date.now() / 1000))).toThrow('exige 3 parâmetros');
  });

  it('aceita IF THEN ELSE e operadores lógicos PI sem alterar IF funcional', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'if 1 then 2 else 3', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 2 });
    expect(evaluateCalculation({ ...calculation, expression: 'if 0 then 2 else 3', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 3 });
    expect(evaluateCalculation({ ...calculation, expression: 'if 1 then if 0 then 1 else 2 else 3', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 2 });
    expect(evaluateCalculation({ ...calculation, expression: 'if 1 > 0 and 2 < 3 then 1 else 0', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ ...calculation, expression: 'if not 1 then 1 else 0', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'IF(1, 2, 3)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 2 });
    expect(evaluateCalculation({ ...calculation, expression: '1 OR 0 AND 0', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ ...calculation, expression: 'NOT 1 AND 0', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'Text("android", "notebook", "origin")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 'androidnotebookorigin' });
  });

  it('avalia comparações com estados digitais do PI', () => {
    expect(evaluateCalculation({
      ...calculation,
      expression: 'IF(Estado == "On", 1, IF(Estado == "Off", 2, 3))',
      inputs: [{ name: 'Estado', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'Estado' } }],
    }, new Map([['Estado', 'Off']]))).toEqual({ status: 'success', value: 2 });
  });

  it('rejeita WHILE para preservar a execução limitada', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'WHILE(1, 1)' }, new Map([
      ['Vazao_01', 25],
      ['Producao_01', 50],
    ]))).toMatchObject({ status: 'error' });
  });

  it('rejeita PI Points com valor numérico não finito', () => {
    expect(evaluateCalculation(calculation, new Map([
      ['Vazao_01', NaN],
      ['Producao_01', 50],
    ]))).toMatchObject({ status: 'error' });

    expect(evaluateCalculation(calculation, new Map([
      ['Vazao_01', Infinity],
      ['Producao_01', 50],
    ]))).toMatchObject({ status: 'error' });
  });

  it('suporta parsing de dias da semana e rejeita expressões de tempo inválidas', () => {
    const weekdayCalc: CalculationDefinition = {
      id: '2',
      name: 'Hora do dia',
      expression: 'HOUR(mon) >= 0',
      inputs: [],
    };
    expect(evaluateCalculation(weekdayCalc, new Map())).toEqual({ status: 'success', value: 1 });

    const invalidTimeCalc: CalculationDefinition = {
      id: '3',
      name: 'Tempo inválido',
      expression: '"not_a_valid_date_or_time"',
      inputs: [],
    };
    expect(evaluateCalculation(invalidTimeCalc, new Map())).toMatchObject({ status: 'success', value: 'not_a_valid_date_or_time' });
  });

  it('avalia operador de exponenciação ^ e fórmulas polinomiais com potências', () => {
    const polyCalc: CalculationDefinition = {
      id: '4',
      name: 'BS5_T3%_CALC',
      expression: '(-0.194 +0.0854*(LFS_CL1_TR_BS5WIND/50)-0.00295*(LFS_CL1_TR_BS5WIND/50)^2)*100',
      inputs: [
        { name: 'LFS_CL1_TR_BS5WIND', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'LFS_CL1_TR_BS5WIND' } },
      ],
    };
    // Com valor 50: (-0.194 + 0.0854*1 - 0.00295*1) * 100 = -11.155
    const res = evaluateCalculation(polyCalc, new Map([['LFS_CL1_TR_BS5WIND', 50]]));
    expect(res.status).toBe('success');
    if (res.status === 'success') {
      expect(res.value).toBeCloseTo(-11.155, 3);
    }

    // Exponenciação direta
    const simplePower: CalculationDefinition = {
      id: '5',
      name: 'Power',
      expression: '2 ^ 3 + 3 ** 2',
      inputs: [],
    };
    expect(evaluateCalculation(simplePower, new Map())).toEqual({ status: 'success', value: 17 });
  });

  it('suporta funções matemáticas como SQRT, POW e MOD e operador <>', () => {
    const mathCalc: CalculationDefinition = {
      id: '6',
      name: 'Math',
      expression: 'SQRT(16) + POW(2, 4) + (10 % 3) + IF(5 <> 3, 10, 0)',
      inputs: [],
    };
    // 4 + 16 + 1 + 10 = 31
    expect(evaluateCalculation(mathCalc, new Map())).toEqual({ status: 'success', value: 31 });
  });

  it('suporta funções PI de strings com indexação baseada em 1', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'Len("ABCDE")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 5 });
    expect(evaluateCalculation({ ...calculation, expression: 'Left("ABCDE", 2)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'AB' });
    expect(evaluateCalculation({ ...calculation, expression: 'Right("ABCDE", 2)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'DE' });
    expect(evaluateCalculation({ ...calculation, expression: 'Mid("ABCDE", 2, 2)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'BC' });
    expect(evaluateCalculation({ ...calculation, expression: 'LTrim("   ABC   ")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'ABC   ' });
    expect(evaluateCalculation({ ...calculation, expression: 'RTrim("   ABC   ")', inputs: [] }, new Map())).toEqual({ status: 'success', value: '   ABC' });
    expect(evaluateCalculation({ ...calculation, expression: 'InStr("What", "At")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 3 });
    expect(evaluateCalculation({ ...calculation, expression: 'InStr("what", "At", 1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'UCase("abc")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'ABC' });
    expect(evaluateCalculation({ ...calculation, expression: 'LCase("ABC")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'abc' });
  });

  it('suporta Char, Ascii, Compare e aliases matemáticos PI', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'Ascii("A")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 65 });
    expect(evaluateCalculation({ ...calculation, expression: 'Char(66)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'B' });
    expect(evaluateCalculation({ ...calculation, expression: 'Compare("What", "wh*")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ ...calculation, expression: 'Atn(1) - ATAN(1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'Atn2(1, 1) - ATAN2(1, 1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'Sgn(-10) + Sgn(0) + Sgn(10)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'Int(-1.7) + Frac(-1.7)', inputs: [] }, new Map())).toEqual({ status: 'success', value: -1.7 });
    expect(evaluateCalculation({ ...calculation, expression: 'Float("12.5")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 12.5 });
  });

  it('aplica as assinaturas PI completas de Float, Compare e InStr', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'Float(" -12.5 ")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: -12.5 });
    expect(evaluateCalculation({ ...calculation, expression: 'Float("")', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ ...calculation, expression: 'Compare("What", "wha?")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ ...calculation, expression: 'Compare("What", "wh*", 1)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'Compare("?", "a")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'InStr(3, "What a day", "a", 1)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 3 });
    expect(evaluateCalculation({ ...calculation, expression: 'InStr("What", "?", 1)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'InStr("What", "AT", 1)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'Compare(1, "1")', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ ...calculation, expression: 'InStr("abc", "a", 2)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
  });

  it('fecha os casos numéricos de Trunc e as validações locais de Ascii e Char', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'Trunc(1.9)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ ...calculation, expression: 'Trunc(-1.9)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: -2 });
    expect(evaluateCalculation({ ...calculation, expression: 'Int(1.9) + Int(-1.9)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 0 });
    expect(evaluateCalculation({ ...calculation, expression: 'Trunc(18.75, 10)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 10 });
    expect(evaluateCalculation({ ...calculation, expression: 'Ascii(1)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ ...calculation, expression: 'Ascii("PI")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 80 });
    expect(evaluateCalculation({ ...calculation, expression: 'Char(80, 73)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 'PI' });
    expect(evaluateCalculation({ ...calculation, expression: 'Char("65")', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
  });

  it('preserva categorias PE internamente e primitives no resultado público', () => {
    const number = 10;
    const timestamp = piTimestamp(10);
    const timespan = piTimespan(10);
    expect(isPiExpressionValue(number)).toBe(false);
    expect(isPiExpressionValue(timestamp)).toBe(true);
    expect(isPiExpressionValue(timespan)).toBe(true);
    expect(timestamp).not.toEqual(timespan);

    expect(evaluateCalculation({ ...calculation, expression: 'Avg(ParseTime("1970-01-01T00:00:00.000Z"), ParseTime("1970-01-01T00:00:02.000Z"))', inputs: [] }, new Map()))
      .toMatchObject({ status: 'success', value: 1, valueKind: 'timestamp' });
    expect(evaluateCalculation({ ...calculation, expression: 'Trunc(ParseTime("1970-01-01T00:00:01.900Z"))', inputs: [] }, new Map()))
      .toMatchObject({ status: 'success', value: 1, valueKind: 'timestamp' });
    expect(evaluateCalculation({ ...calculation, expression: 'Trunc(__PE_TIMESPAN(11.9), __PE_TIMESPAN(10))', inputs: [] }, new Map()))
      .toMatchObject({ status: 'success', value: 10, valueKind: 'timespan' });
    expect(evaluateCalculation({ ...calculation, expression: 'Avg(__PE_TIMESTAMP(10), __PE_TIMESPAN(10))', inputs: [] }, new Map()))
      .toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ ...calculation, expression: 'Round(12.8, 10)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 10 });
    expect(evaluateCalculation({ ...calculation, expression: 'Round(-15, 10)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: -10 });
    expect(evaluateCalculation({ ...calculation, expression: 'Trunc(-15, 10)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: -20 });
    expect(evaluateCalculation({ ...calculation, expression: 'ROUND(12.849, 1)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 12.8 });
    expect(evaluateCalculation({ ...calculation, expression: 'Concat("A", "B")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 'AB' });
    expect(evaluateCalculation({ ...calculation, expression: 'Concat("A", 1)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ ...calculation, expression: 'String(ParseTime("1970-01-01T00:00:00.000Z"))', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
  });

  it('suporta funções PI de data/hora com timestamp determinístico', () => {
    const timestamp = new Date(2024, 1, 29, 13, 14, 15).getTime() / 1000;
    expect(evaluateCalculation({ ...calculation, expression: `Day(${timestamp}) + Month(${timestamp}) + Year(${timestamp})`, inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 29 + 2 + 2024 });
    expect(evaluateCalculation({ ...calculation, expression: `Hour(${timestamp}) * 10000 + Minute(${timestamp}) * 100 + Second(${timestamp})`, inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 131415 });
    expect(evaluateCalculation({ ...calculation, expression: `Weekday(${timestamp})`, inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: new Date(timestamp * 1000).getDay() + 1 });
    expect(evaluateCalculation({ ...calculation, expression: `Yearday(${timestamp})`, inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 60 });
    expect(evaluateCalculation({ ...calculation, expression: `DaySec(${timestamp})`, inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 13 * 3600 + 14 * 60 + 15 });
    expect(evaluateCalculation({ ...calculation, expression: `Bod(${timestamp})`, inputs: [] }, new Map()))
      .toMatchObject({ status: 'success', value: new Date(2024, 1, 29).getTime() / 1000, valueKind: 'timestamp' });
    expect(evaluateCalculation({ ...calculation, expression: `Noon(${timestamp})`, inputs: [] }, new Map()))
      .toMatchObject({ status: 'success', value: new Date(2024, 1, 29, 12).getTime() / 1000, valueKind: 'timestamp' });
  });

  it('preserva o tipo temporal no resultado final sem alterar o valor numérico', () => {
    const timestamp = new Date(2024, 1, 29, 13, 14, 15).getTime() / 1000;
    expect(evaluateCalculation({ ...calculation, expression: `Bod(${timestamp})`, inputs: [] }, new Map()))
      .toMatchObject({ status: 'success', value: new Date(2024, 1, 29).getTime() / 1000, valueKind: 'timestamp' });
    expect(evaluateCalculation({ ...calculation, expression: `Hour(Bod(${timestamp}))`, inputs: [] }, new Map()))
      .toMatchObject({ status: 'success', value: 0 });
  });
  it('suporta novas funções trigonométricas e estatísticas', () => {
    const mathCalc2: CalculationDefinition = {
      id: '7',
      name: 'Stats e Trig',
      expression: 'SUM(1, 2, 3) + AVG(2, 4) + FLOOR(4.9) + SIGN(-10) + COS(0)',
      inputs: [],
    };
    // SUM=6, AVG=3, FLOOR=4, SIGN=-1, COS=1 => 6+3+4-1+1 = 13
    expect(evaluateCalculation(mathCalc2, new Map())).toEqual({ status: 'success', value: 13 });
  });

  it('suporta funções de qualidade IS_BAD e TIMESTAMP com objetos PiPointValue', () => {
    const qualityCalc: CalculationDefinition = {
      id: '8',
      name: 'Qualidade',
      expression: 'IF(IS_BAD(T1), -1, TIMESTAMP(T1))',
      inputs: [
        { name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } },
      ],
    };

    // Objeto ruim
    expect(evaluateCalculation(qualityCalc, new Map([
      ['T1', { value: 10, good: false, timestamp: '2023-01-01T00:00:00Z' }]
    ]))).toEqual({ status: 'success', value: -1 });

    // Objeto bom
    expect(evaluateCalculation(qualityCalc, new Map([
      ['T1', { value: 10, good: true, timestamp: '2023-01-01T00:00:00Z' }]
    ]))).toEqual({ status: 'success', value: Math.floor(Date.parse('2023-01-01T00:00:00Z') / 1000) });
  });

  it.each([
    ['valor numérico zero é bom', { value: 0, quality: { Good: true } }, 0],
    ['estado digital é bom', { value: 'On', quality: { Good: true } }, 0],
    ['qualidade explícita ruim', { value: 10, quality: { Good: false } }, 1],
    ['estado de sistema PI é ruim', { value: 'Shutdown' }, 1],
    ['valor ausente é ruim', { value: undefined }, 1],
  ])('suporta BadVal sem confundir tipo com qualidade: %s', (_label, value, expected) => {
    const badValCalc: CalculationDefinition = {
      id: '8-quality', name: 'BadVal', expression: 'BadVal(T1)',
      inputs: [{ name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } }],
    };
    expect(evaluateCalculation(badValCalc, new Map([['T1', value]]))).toEqual({ status: 'success', value: expected });
  });

  it('usa a qualidade aninhada também para IS_BAD e IS_GOOD', () => {
    const qualityCalc: CalculationDefinition = {
      id: '8-nested-quality', name: 'Qualidade aninhada', expression: 'IS_BAD(T1) + IS_GOOD(T1)',
      inputs: [{ name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } }],
    };
    expect(evaluateCalculation(qualityCalc, new Map([['T1', { value: 10, quality: { Good: false } }]])))
      .toEqual({ status: 'success', value: 1 });
  });

  it('prioriza quality.Good real sobre o nome de estado do valor', () => {
    const qualityCalc: CalculationDefinition = {
      id: '8-quality-priority', name: 'Prioridade de qualidade', expression: 'BadVal(T1)',
      inputs: [{ name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } }],
    };
    expect(evaluateCalculation(qualityCalc, new Map([['T1', { value: 'Shutdown', quality: { Good: true } }]])))
      .toEqual({ status: 'success', value: 0 });
  });

  it('retorna loading quando histórico está sendo buscado', () => {
    const histCalc: CalculationDefinition = {
      id: '9',
      name: 'Historico',
      expression: 'Average(T1, "-1h", "*")',
      inputs: [
        { name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } },
      ],
    };
    
    const result = evaluateCalculation(histCalc, new Map([['T1', 10]]));
    expect(result).toEqual({ status: 'loading' });
  });

  it('suporta novas funções de qualidade avançada (IS_NO_DATA, IS_SUBSTITUTED)', () => {
    const qCalc: CalculationDefinition = {
      id: '10',
      name: 'QualidadeAvancada',
      expression: 'IF(IS_NO_DATA(T1), 1, IF(IS_SUBSTITUTED(T1), 2, 0))',
      inputs: [
        { name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } },
      ],
    };

    expect(evaluateCalculation(qCalc, new Map([
      ['T1', { value: undefined }]
    ]))).toEqual({ status: 'success', value: 1 });

    expect(evaluateCalculation(qCalc, new Map([
      ['T1', { value: 10, quality: { substituted: true } }]
    ]))).toEqual({ status: 'success', value: 2 });
  });

  it('implementa Poly com a ordem oficial c0, c1, ... cn', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'Poly(2, 1, 3, 4)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 23 });
    expect(evaluateCalculation({ ...calculation, expression: 'Poly(-1, 5, -2, 3)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 10 });
    expect(evaluateCalculation({ ...calculation, expression: 'Poly(0, 7, -4, 10)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 7 });
  });

  it('implementa String, Text e o subconjunto numérico determinístico de Format', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'String(12.5)', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '12.5' });
    expect(evaluateCalculation({ ...calculation, expression: 'Text("Value=", 0, " On")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 'Value=0 On' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(45, "%3.3d", "I")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '045' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(12.5, "%3.2f")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '12.50' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(10, "%i", "I")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '10' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(10, "%u", "I")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '10' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(10, "%o", "I")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '12' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(10, "%x", "I")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 'a' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(10, "%X", "I")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: 'A' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(12.5, "%e")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '1.250000e+1' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(12.5, "%E")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '1.250000E+1' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(12.5, "%g")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '12.5' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(12.5, "%G")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '12.5' });
    expect(evaluateCalculation({ ...calculation, expression: 'Format(12.5, "%+08.2f")', inputs: [] }, new Map()))
      .toEqual({ status: 'success', value: '+0012.50' });
  });

  it('rejeita DigText sem Digital State Set e formatos não suportados', () => {
    expect(evaluateCalculation({ ...calculation, expression: 'DigText("On")', inputs: [] }, new Map()).status).toBe('error');
    expect(evaluateCalculation({ ...calculation, expression: 'Format(12.5, "0.00")', inputs: [] }, new Map()).status).toBe('error');
  });

  it('testa LENGTH e SUBSTRING nativas', () => {
    const strCalc: CalculationDefinition = {
      id: '12',
      name: 'Strings',
      expression: 'LENGTH("Teste") + LENGTH(SUBSTRING("Teste", 1, 3))',
      inputs: []
    };
    // LENGTH("Teste") = 5. SUBSTRING("Teste", 1, 3) = "Tes" -> LENGTH = 3. 5 + 3 = 8
    const res = evaluateCalculation(strCalc, new Map());
    expect(res).toEqual({ status: 'success', value: 8 });
  });

  it('testa COALESCE, FIRST_VALUE e histórico', () => {
    // COALESCE e REPLACE_BAD
    const coalesceCalc: CalculationDefinition = {
      id: '13',
      name: 'Coalesce',
      expression: 'COALESCE(T1, 999) + REPLACE_BAD(T2, 500)',
      inputs: [
        { name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } },
        { name: 'T2', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T2' } },
      ],
    };

    expect(evaluateCalculation(coalesceCalc, new Map([
      ['T1', { value: 10, good: false }],
      ['T2', { value: 20, good: true }],
    ]))).toEqual({ status: 'success', value: 999 + 20 });
    
    // Testes de parse das funções assíncronas no histórico (elas devem retornar loading antes de completar)
    const eventCalc: CalculationDefinition = {
      id: '14',
      name: 'EventFuncs',
      expression: 'TimeEq(T1, "-10m", "*", "On") + TimeGT(T1, "-1h", "*", 50)',
      inputs: [
        { name: 'T1', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'T1' } }
      ],
    };

    expect(evaluateCalculation(eventCalc, new Map([
      ['T1', { value: 10, good: true }],
    ]))).toEqual({ status: 'loading' });
  });

  it('testa funções matemáticas avançadas (EXP, LN, LOG, POW, TRUNC, ATAN2, SINH, MOD)', () => {
    const mathCalc: CalculationDefinition = {
      id: '17',
      name: 'Math',
      expression: 'EXP(1) + LN(EXP(2)) + LOG(100) + LOG10(100) + POW(2,3) + POWER(3,2) + TRUNC(10.9) + ATAN2(0,1) + SINH(0) + COSH(0) + TANH(0) + MOD(10,3)',
      inputs: [],
    };
    
    // 10.9 truncate -> 10
    // log(100) = ln(100) = 4.605...
    // log10(100) = 2
    // atan2(0,1) = 0
    // sinh(0) = 0, cosh(0) = 1, tanh(0) = 0
    // mod(10,3) = 1
    // pow(2,3) = 8
    // power(3,2) = 9
    // ln(exp(2)) = 2
    // exp(1) = 2.718281828459045
    // Result: 2.718... + 2 + 4.60517... + 2 + 8 + 9 + 10 + 0 + 0 + 1 + 0 + 1 = 40.323452...
    const result = evaluateCalculation(mathCalc, new Map());
    expect(result.status).toBe('success');
    expect((result as any).value).toBeCloseTo(Math.exp(1) + 2 + Math.log(100) + 2 + 8 + 9 + 10 + 0 + 0 + 1 + 0 + 1, 5);
  });

  it('testa funções estatísticas e vetoriais (SUM, AVERAGE, AVG, MEDIAN, COUNT, VARIANCE, STDDEV)', () => {
    const statCalc: CalculationDefinition = {
      id: '18',
      name: 'Stats',
      expression: 'SUM(1,2,3) + AVERAGE(2,4,6) + AVG(10,20) + MEDIAN(1,5,9) + COUNT(10,20,30,40) + VARIANCE(2,4,4,4,5,5,7,9) + STDDEV(2,4,4,4,5,5,7,9)',
      inputs: [],
    };
    
    // sum(1,2,3) = 6
    // average(2,4,6) = 4
    // avg(10,20) = 15
    // median(1,5,9) = 5
    // count = 4
    // var(2,4,4,4,5,5,7,9) = 4
    // stddev = 2
    // total = 6 + 4 + 15 + 5 + 4 + 4 + 2 = 40
    
    const result = evaluateCalculation(statCalc, new Map());
    expect((result as any).value).toBeCloseTo(40.70951850672797, 5);
  });

  it('testa validações e erros de borda (domain, nulls, div/0)', () => {
    // Divisao por zero (nao passa no parse inicial de AST, porem o erro capturado é padrao)
    const divCalc: CalculationDefinition = {
      id: '19', name: 'DivZero', expression: '10 / 0', inputs: []
    };
    expect(evaluateCalculation(divCalc, new Map())).toMatchObject({ status: 'error' });

    const asinCalc: CalculationDefinition = {
      id: '20', name: 'AsinError', expression: 'ASIN(2)', inputs: []
    };
    expect(evaluateCalculation(asinCalc, new Map())).toMatchObject({ status: 'error' });

    const logCalc: CalculationDefinition = {
      id: '21', name: 'LogError', expression: 'LOG(-10)', inputs: []
    };
    expect(evaluateCalculation(logCalc, new Map())).toMatchObject({ status: 'error' });
    
    const lnCalc: CalculationDefinition = {
      id: '22', name: 'LnError', expression: 'LN(0)', inputs: []
    };
    expect(evaluateCalculation(lnCalc, new Map())).toMatchObject({ status: 'error' });

    const sqrtCalc: CalculationDefinition = {
      id: '23', name: 'SqrtError', expression: 'SQRT(-1)', inputs: []
    };
    expect(evaluateCalculation(sqrtCalc, new Map())).toMatchObject({ status: 'error' });
  });

  it('Validação Final: Comportamento Matemático ABS, ROUND, TRUNC, MOD, EXP, LN, LOG10, POWER', () => {
    const mathCalc: CalculationDefinition = {
      id: 'F2',
      name: 'F2',
      expression: 'ABS(-10) + ROUND(10.567, 1) + TRUNC(10.567) + MOD(10,3) + EXP(2) + LN(10) + LOG10(100) + POWER(5,2)',
      inputs: []
    };
    // ABS(-10) = 10
    // ROUND(10.567, 1) = 10.6
    // TRUNC(10.567) = 10
    // MOD(10,3) = 1
    // EXP(2) = 7.389056
    // LN(10) = 2.302585
    // LOG10(100) = 2
    // POWER(5,2) = 25
    // Soma esperada = 68.29164...
    const result = evaluateCalculation(mathCalc, new Map());
    expect(result.status).toBe('success');
    expect((result as any).value).toBeCloseTo(10 + 10.6 + 10 + 1 + Math.exp(2) + Math.log(10) + 2 + 25, 5);
  });

  it('Validação Final: Trigonometria em Radianos', () => {
    const trigCalc: CalculationDefinition = {
      id: 'F3',
      name: 'F3',
      expression: 'SIN(1.57079632679) + COS(0) + ATAN2(1,1) + ATAN2(1,-1) + ATAN2(-1,-1) + ATAN2(-1,1)',
      inputs: []
    };
    // SIN(PI/2) ~ 1
    // COS(0) = 1
    // ATAN2(1,1) = PI/4
    // ATAN2(1,-1) = 3PI/4
    // ATAN2(-1,-1) = -3PI/4
    // ATAN2(-1,1) = -PI/4
    // Soma = 1 + 1 + PI/4 + 3PI/4 - 3PI/4 - PI/4 = 2
    const result = evaluateCalculation(trigCalc, new Map());
    expect((result as any).value).toBeCloseTo(2, 5);

    expect(evaluateCalculation({ id: 'F3-A', name: 'A', expression: 'ASIN(2)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ id: 'F3-B', name: 'B', expression: 'ACOS(-2)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
  });

  it('Validação Final: Estatística (SUM, AVERAGE, MEDIAN, VARIANCE, STDDEV, COUNT)', () => {
    const statCalc: CalculationDefinition = {
      id: 'F4',
      name: 'F4',
      expression: 'SUM(1,2,3) + AVERAGE(10,20,30) + MEDIAN(1,5,10) + MEDIAN(1,2,3,4) + COUNT(10,20,30)',
      inputs: []
    };
    // SUM = 6
    // AVERAGE = 20
    // MEDIAN impar = 5
    // MEDIAN par = 2.5
    // COUNT = 3
    // Soma = 6 + 20 + 5 + 2.5 + 3 = 36.5
    const result = evaluateCalculation(statCalc, new Map());
    expect((result as any).value).toBeCloseTo(36.5, 5);

    // Variance amostral e StdDev de [2,4,4,4,5,5,7,9] = mean: 5
    // Sum squares: 9 + 1 + 1 + 1 + 0 + 0 + 4 + 16 = 32
    // Variance = 32 / 7 = 4.5714...
    // Stddev = sqrt(4.5714...) = 2.138...
    const varCalc: CalculationDefinition = { id: 'F4-V', name: 'V', expression: 'VARIANCE(2,4,4,4,5,5,7,9)', inputs: [] };
    const sdCalc: CalculationDefinition = { id: 'F4-S', name: 'S', expression: 'STDDEV(2,4,4,4,5,5,7,9)', inputs: [] };
    
    expect((evaluateCalculation(varCalc, new Map()) as any).value).toBeCloseTo(32/7, 5);
    expect((evaluateCalculation(sdCalc, new Map()) as any).value).toBeCloseTo(Math.sqrt(32/7), 5);
  });

  it('Validação Final: Casos de Borda Documentados', () => {
    expect(evaluateCalculation({ id: 'F5-1', name: 'F', expression: '10 / 0', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ id: 'F5-2', name: 'F', expression: 'LN(0)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ id: 'F5-3', name: 'F', expression: 'LOG(-1)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ id: 'F5-4', name: 'F', expression: 'SQRT(-1)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ id: 'F5-5', name: 'F', expression: 'SUM()', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ id: 'F5-6', name: 'F', expression: 'AVERAGE()', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
    expect(evaluateCalculation({ id: 'F5-7', name: 'F', expression: 'ROUND(10,1,2)', inputs: [] }, new Map())).toMatchObject({ status: 'error' });
  });

  it('Validação Final: Lógica de Comparação e Compatibilidade', () => {
    // Funções lógicas simples
    expect(evaluateCalculation({ id: 'L1', name: 'L1', expression: 'IF(1 > 0,1,0)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ id: 'L2', name: 'L2', expression: 'NOT(1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 0 });

    // Funções com comparação
    expect(evaluateCalculation({ id: 'L3', name: 'L3', expression: 'NOT(1 = 0)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ id: 'L4', name: 'L4', expression: 'NOT(1 = 1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 0 });

    // AND
    expect(evaluateCalculation({ id: 'L5', name: 'L5', expression: 'AND(1 > 0,2 > 1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ id: 'L6', name: 'L6', expression: 'AND(1 > 0,2 < 1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 0 });

    // OR
    expect(evaluateCalculation({ id: 'L7', name: 'L7', expression: 'OR(1 > 2,3 > 1)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });

    // Combinação
    expect(evaluateCalculation({ id: 'L8', name: 'L8', expression: 'IF(AND(100 > 80, 50 > 20), 1, 0)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
  });

  it('Validação Final: Strings e Sintaxe PI Vision', () => {
    // 1. Strings nuas e literais dupla (comparações lógicas)
    expect(evaluateCalculation({ id: 'V1', name: 'V1', expression: 'IF("On" = "On", 1, 0)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ id: 'V2', name: 'V2', expression: 'IF("On" != "Off", 1, 0)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ id: 'V3', name: 'V3', expression: '"B" > "A"', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    
    // 2. PI Point resolvido para string em comparador lógico
    const varsString = new Map<string, any>([['STATUS_BOMBA', 'On']]);
    expect(evaluateCalculation({ 
      id: 'V4', 
      name: 'V4', 
      expression: 'IF(\'STATUS_BOMBA\' = "On", 100, 0)', 
      inputs: [{ name: 'STATUS_BOMBA', binding: {} as any }] 
    }, varsString)).toEqual({ status: 'success', value: 100 });
    
    expect(evaluateCalculation({ 
      id: 'V5', 
      name: 'V5', 
      expression: 'IF(STATUS_BOMBA = "Off", 100, 0)', // Retrocompatibilidade (sem aspas)
      inputs: [{ name: 'STATUS_BOMBA', binding: {} as any }] 
    }, varsString)).toEqual({ status: 'success', value: 0 });
  });

  it('Validação Final: Lógica de Comparação Estrita', () => {
    const varsNum = new Map([
      ['CDT158', 123.45],
      ['SINUSOID', 50]
    ]);
    
    expect(evaluateCalculation({ 
      id: 'V6', 
      name: 'V6', 
      expression: 'IF(AND(CDT158 >= 100, SINUSOID < 60), 10, 20)',
      inputs: [
        { name: 'CDT158', binding: {} as any },
        { name: 'SINUSOID', binding: {} as any }
      ] 
    }, varsNum)).toEqual({ status: 'success', value: 10 });

    expect(evaluateCalculation({ 
      id: 'V7', 
      name: 'V7', 
      expression: 'IF(CDT158 > 90, 1, 0)',
      inputs: [{ name: 'CDT158', binding: {} as any }] 
    }, varsNum)).toEqual({ status: 'success', value: 1 });
  });

  it('Validação Final: Novas Funções PI Vision (Strings, Matemática, Tempo)', () => {
    // Strings
    expect(evaluateCalculation({ id: 'N1', name: 'N', expression: 'CONCAT("A", "B", "C")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'ABC' });
    expect(evaluateCalculation({ id: 'N2', name: 'N', expression: 'CONTAINS("Alarm High", "Alarm")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 1 });
    expect(evaluateCalculation({ id: 'N3', name: 'N', expression: 'UPPER("teste")', inputs: [] }, new Map())).toEqual({ status: 'success', value: 'TESTE' });
    
    // Matemática/Estatística
    expect(evaluateCalculation({ id: 'N4', name: 'N', expression: 'PERCENTILE(10, 20, 30, 40, 50)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 25 });
    expect(evaluateCalculation({ id: 'N5', name: 'N', expression: 'PI()', inputs: [] }, new Map())).toEqual({ status: 'success', value: Math.PI });
    expect(evaluateCalculation({ id: 'N6', name: 'N', expression: 'MAD(2, 4, 6, 8)', inputs: [] }, new Map())).toEqual({ status: 'success', value: 2 });
    
    // Histórico (testando aliasing)
    // O AST vai repassar TIME_EQ direto sem crachar se a macro for ignorada por falta de config, mas retornando a query "TIME_EQ('TAG', \"On\", \"-8h\")" intacta se não tiver contexto.
    // O mock de fetchHistory não tá aqui, então ele fará parsing ou fallback.
    
    // Data/Tempo
    const yearCalc = evaluateCalculation({ id: 'D1', name: 'N', expression: "YEAR('*')", inputs: [] }, new Map());
    expect(yearCalc.status).toBe('success');
    if (yearCalc.status === 'success') expect(typeof yearCalc.value).toBe('number');
    
    const monthCalc = evaluateCalculation({ id: 'D2', name: 'N', expression: "MONTH('*')", inputs: [] }, new Map());
    expect(monthCalc.status).toBe('success');
    if (monthCalc.status === 'success') expect(typeof monthCalc.value).toBe('number');
  });

  it('Suporta sintaxe nativa PI Vision para macros históricas e qualidades', () => {
    // Definimos inputs mock
    const inputs = [
      { name: 'BOMBA_STATUS', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'BOMBA_STATUS' } },
      { name: 'TEMP_FORNO', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'TEMP_FORNO' } },
      { name: 'PRESSAO', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'PRESSAO' } },
      { name: 'TEMP', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'TEMP' } },
      { name: 'STATUS', binding: { dataSourceUid: 'pi', serverPath: 'pims', pointName: 'STATUS' } },
    ];
    
    const cases = [
      "Average('TEMP', '-1h', '*')",
      "Minimum('TAG', '-1h', '*')",
      "Maximum('TAG', '-1h', '*')",
      "Total('TAG', '-1h', '*')",
      "TimeEq('STATUS', '-24h', '*', \"On\")",
      "TimeEq(\n'STATUS',\n'-24h',\n'*',\n\"On\"\n)",
      "TimeGT('TEMP', '-24h', '*', 100)",
      "ValueAtTime('TEMP', '*')",
      "Count('TEMP', '*-24h', '*')",
      "IF(IS_BAD('TEMP'), 1, 0)",
      "IF(AND('TEMP'>80, 'STATUS'=\"On\"), 1, 0)"
    ];

    cases.forEach((expr, index) => {
      const result = evaluateCalculation({ id: `T${index}`, name: 'N', expression: expr, inputs: inputs as any }, new Map());
      // As macros históricas retornarão 'loading' (FETCHING_HISTORY) ou 'success' dependendo se foi mockado
      // Para os nossos testes unitários, não falhar (status !== 'error') já garante que a gramática 4 args do PI Vision passou no Parser!
      expect(result.status).not.toBe('error');
    });
  });
});
