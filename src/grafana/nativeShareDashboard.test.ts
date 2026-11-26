import { appendProgramming, createDisplayDocument, createProgramming } from '../display';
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
});
