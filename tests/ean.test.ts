import { describe, expect, it } from 'vitest';
import { normalizeEan } from '../src/lib/ean';

describe('normalizeEan', () => {
  it('should keep a 13-digit barcode, spaces and hyphens left out', () => {
    expect(normalizeEan('3000000000150')).toBe('3000000000150');
    expect(normalizeEan('3 000000 000150')).toBe('3000000000150');
    expect(normalizeEan('300-0000-000150')).toBe('3000000000150');
  });

  it('should restore the leading zero a spreadsheet drops from a 12-digit UPC', () => {
    expect(normalizeEan('612345678905')).toBe('0612345678905');
  });

  it('should refuse anything that is not a barcode', () => {
    expect(normalizeEan('AMEVI')).toBeNull();
    expect(normalizeEan('30000')).toBeNull();
    expect(normalizeEan('7 Wonders')).toBeNull();
  });
});
