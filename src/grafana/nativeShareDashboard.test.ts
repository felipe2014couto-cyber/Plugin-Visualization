import { appendProgramming, createDisplayDocument, createProgramming } from '../display';
import type { ProgrammingElement } from '../display/createProgramming';
import { piBindingResultKey } from '../pi/piPointBinding';
import { createNativeSharePanel } from './nativeShareDashboard';

describe('Programming em displays compartilhados', () => {
  const makeDisplay = (sipEnabled: boolean) => {
    const display = createDisplayDocument({ id: 'share-programming', name: 'Programming' });
    const element = createProgramming({
      html: '<div></div>',
      css: '',
      javascript: '',
      query: [],
      sip: { enabled: sipEnabled, sql: 'SELECT 1 FROM DUAL' },
    });
    return appendProgramming(display, element);
  };

  it('bloqueia a publicação de Programming que depende de sessão SIP privada', () => {
    expect(() => createNativeSharePanel(makeDisplay(true))).toThrow(/Programming com dados SIP não pode ser publicado/);
  });

  it('preserva o compartilhamento de Programming que usa somente PIMS', () => {
    expect(() => createNativeSharePanel(makeDisplay(false))).not.toThrow();
  });

  it('preserva aliases e deduplica uma tag histórica usada em vários Programmmings', () => {
    const binding = { dataSourceUid: 'pi-main', serverPath: 'PIMS', pointName: 'LFS_DC1_ST_200' };
    const first = createProgramming({ html: '<div />', css: '', javascript: '', lastValue: false, query: [{ name: 'UM', binding }] });
    const second = createProgramming({ html: '<div />', css: '', javascript: '', lastValue: false, query: [{ name: 'VELOCIDADE', binding }] });
    const display = appendProgramming(appendProgramming(createDisplayDocument({ id: 'share-aliases' }), first), second);
    const panel = createNativeSharePanel(display);
    const programs = panel.options.display.elements.filter((element) => element.type === 'programming') as ProgrammingElement[];
    const sharedBinding = programs[0].properties.query[0].binding;

    expect(panel.targets).toHaveLength(1);
    expect((panel.targets[0] as { recordedValues: unknown; useLastValue: unknown }).recordedValues).toEqual({ enable: true, maxNumber: 360, boundaryType: 'Inside' });
    expect((panel.targets[0] as { useLastValue: unknown }).useLastValue).toEqual({ enable: false });
    expect(sharedBinding).toEqual({ dataSourceUid: 'grafana', serverPath: 'public', pointName: 'PI1' });
    expect(programs.map((element) => element.properties.query[0].name)).toEqual(['UM', 'VELOCIDADE']);
    expect(panel.options.refIds[piBindingResultKey(sharedBinding!)]).toBe('PI1');
  });

  it('consulta snapshots no fim do período para último valor e limites sem usar Outside', () => {
    const binding = { dataSourceUid: 'pi-main', serverPath: 'PIMS', pointName: 'TAG' };
    const historical = createProgramming({ html: '', css: '', javascript: '', lastValue: false, query: [{ name: 'HISTÓRICO', binding }] });
    const latest = createProgramming({ html: '', css: '', javascript: '', lastValue: true, query: [{ name: 'ATUAL', binding }] });
    const limit = createProgramming({ html: '', css: '', javascript: '', lastValue: false, query: [{ name: 'TAG_LIM_INF', binding }] });
    const display = [historical, latest, limit].reduce(appendProgramming, createDisplayDocument({ id: 'share-modes' }));
    const panel = createNativeSharePanel(display);
    expect(panel.targets).toHaveLength(2);
    expect(panel.targets.map((target) => target.recordedValues)).toEqual([
      { enable: true, maxNumber: 360, boundaryType: 'Inside' },
      { enable: false, maxNumber: 360, boundaryType: 'Inside' },
    ]);
    expect(panel.targets.map((target) => target.useLastValue)).toEqual([{ enable: false }, { enable: true }]);
    expect(panel.options.limitRefIds).toEqual(['PI2']);
  });
});
