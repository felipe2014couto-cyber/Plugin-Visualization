import { normalizeSample, valueToDisplayText } from '../data/DataNormalizer';

describe('vision3d data normalization', () => {
  it('preserves digital text and unknown quality without converting to a number or good', () => {
    const sample = normalizeSample({ id: 'state', value: '1', timestamp: '2025-01-01T00:00:00Z', source: 'pi', now: Date.parse('2025-01-01T00:00:01Z') });
    expect(sample.value).toBe('1');
    expect(sample.valueType).toBe('string');
    expect(sample.quality).toBe('unknown');
  });

  it('keeps missing values absent and reports bad quality and stale samples', () => {
    expect(normalizeSample({ id: 'missing', value: null, source: 'pi' }).value).toBeNull();
    expect(normalizeSample({ id: 'bad', value: 2, quality: { good: false }, source: 'pi' }).quality).toBe('bad');
    expect(normalizeSample({ id: 'old', value: 2, timestamp: '2020-01-01T00:00:00Z', staleAfterMs: 100, source: 'pi', now: Date.parse('2020-01-01T00:01:00Z') }).updateState).toBe('stale');
  });

  it('formats unavailable data explicitly', () => {
    expect(valueToDisplayText(undefined)).toBe('Sem dados');
  });
});
