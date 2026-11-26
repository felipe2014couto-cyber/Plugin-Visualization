import { historicalPageRange, historicalTableRows } from '../tableHistorical';
import { createTable } from '../createTable';
import { parseImportedDisplay, serializeDisplay } from '../displayTransfer';
import { createDisplayDocument } from '../createDisplayDocument';

const a = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'A' };
const b = { dataSourceUid: 'ds', serverPath: 'pims', pointName: 'B' };

describe('historical table helpers', () => {
  it('aligns all tags by timestamp and leaves missing values empty', () => {
    const table = createTable({ item: { binding: a } });
    table.properties.items.push({ binding: b });
    const rows = historicalTableRows(table.properties.items, {
      'ds\u0000pims\u0000A': { status: 'success', series: { pointName: 'A', points: [{ time: 10, value: 1 }, { time: 20, value: 2 }] } },
      'ds\u0000pims\u0000B': { status: 'success', series: { pointName: 'B', points: [{ time: 20, value: 9 }, { time: 30, value: 8 }] } },
    });
    expect(rows).toEqual([{ timestamp: 10, values: [1, undefined] }, { timestamp: 20, values: [2, 9] }, { timestamp: 30, values: [undefined, 8] }]);
  });

  it('computes bounded page ranges for large result sets', () => {
    expect(historicalPageRange(251, 0, 100)).toEqual({ start: 1, end: 100, pageCount: 3 });
    expect(historicalPageRange(251, 99, 100)).toEqual({ start: 201, end: 251, pageCount: 3 });
    expect(historicalPageRange(0, 0, 100)).toEqual({ start: 0, end: 0, pageCount: 1 });
  });

  it('defaults old saved table displays to Normal and round-trips historical settings', () => {
    const document = createDisplayDocument({ id: 'd' });
    const table = createTable({ id: 't', item: { binding: a } });
    document.elements = [table];
    const oldSerialized = serializeDisplay(document).replace('"mode": "normal",\n', '').replace('"samplingIntervalMs": 60000,\n', '').replace('"maxRowsPerPage": 100,\n', '');
    const oldImported = parseImportedDisplay(oldSerialized);
    expect(oldImported.elements[0].properties).toMatchObject({ mode: 'normal', samplingIntervalMs: 60000, maxRowsPerPage: 100 });
    table.properties.mode = 'historical';
    table.properties.samplingIntervalMs = 30_000;
    table.properties.maxRowsPerPage = 50;
    expect(parseImportedDisplay(serializeDisplay(document)).elements[0].properties).toMatchObject({ mode: 'historical', samplingIntervalMs: 30_000, maxRowsPerPage: 50 });
  });
});
