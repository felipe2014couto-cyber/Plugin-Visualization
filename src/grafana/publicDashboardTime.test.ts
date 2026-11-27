import { getGrafanaTimeQuery, updateTimeRangeOrRefresh } from './publicDashboardTime';

describe('public dashboard time controls', () => {
  it('keeps relative intervals relative so Now continues advancing', () => {
    expect(getGrafanaTimeQuery({
      startExpression: '*-2d',
      endExpression: '*',
      range: { from: 1_000, to: 172_801_000 },
    })).toEqual({ from: 'now-2d', to: 'now' });
  });

  it('passes absolute date selections to Grafana as epoch milliseconds', () => {
    expect(getGrafanaTimeQuery({
      startExpression: '2026-11-27 08:00:00',
      endExpression: '2026-11-27 10:00:00',
      range: { from: 1_795_768_800_000, to: 1_795_776_000_000 },
    })).toEqual({ from: '1795768800000', to: '1795776000000' });
  });

  it('requests data refresh for an unchanged period and changes Grafana query range otherwise', () => {
    const selection = { startExpression: '*-8h', endExpression: '*', range: { from: 0, to: 28_800_000 } };
    const updateQuery = jest.fn();
    const refresh = jest.fn();
    updateTimeRangeOrRefresh(selection, new URLSearchParams('from=now-8h&to=now'), updateQuery, refresh);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(updateQuery).not.toHaveBeenCalled();

    updateTimeRangeOrRefresh(selection, new URLSearchParams(), updateQuery, refresh);
    expect(updateQuery).toHaveBeenCalledWith({ from: 'now-8h', to: 'now' });
  });
});
