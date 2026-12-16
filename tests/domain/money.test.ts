import { describe, expect, it } from 'vitest';
import {
  documentTotals, formatMoney, labourAmount, lineTotals, margin, money, round2, sum,
} from '../../src/domain/money.js';

describe('round2', () => {
  it('rounds half away from zero, as accounts packages do', () => {
    expect(round2('0.125').toFixed(2)).toBe('0.13');
    expect(round2('2.345').toFixed(2)).toBe('2.35');
    expect(round2('1.005').toFixed(2)).toBe('1.01');
  });

  it('does not drift the way binary floating point does', () => {
    // The reason money is never a float: 0.1 + 0.2 === 0.30000000000000004
    expect(money('0.1').plus('0.2').toFixed(2)).toBe('0.30');
    const hundredTenPences = sum(Array.from({ length: 100 }, () => '0.10'));
    expect(hundredTenPences.toFixed(2)).toBe('10.00');
  });
});

describe('lineTotals', () => {
  it('keeps net + vat exactly equal to gross', () => {
    const t = lineTotals(3, '19.99', 20);
    expect(t.net.toFixed(2)).toBe('59.97');
    expect(t.vat.toFixed(2)).toBe('11.99');
    expect(t.gross.toFixed(2)).toBe('71.96');
    expect(t.net.plus(t.vat).equals(t.gross)).toBe(true);
  });

  it('handles a zero-rated line', () => {
    const t = lineTotals(2, '50.00', 0);
    expect(t.vat.toFixed(2)).toBe('0.00');
    expect(t.gross.toFixed(2)).toBe('100.00');
  });

  it('rounds the net before taking VAT so the stored figures agree', () => {
    const t = lineTotals('1.5', '10.333', 20);
    expect(t.net.toFixed(2)).toBe('15.50');
    expect(t.vat.toFixed(2)).toBe('3.10');
    expect(t.net.plus(t.vat).equals(t.gross)).toBe(true);
  });
});

describe('documentTotals', () => {
  it('sums rounded lines without re-rounding them', () => {
    const lines = [lineTotals(1, '0.01', 20), lineTotals(1, '0.01', 20), lineTotals(1, '0.01', 20)];
    const totals = documentTotals(lines);
    expect(totals.net.toFixed(2)).toBe('0.03');
    expect(totals.net.plus(totals.vat).equals(totals.gross)).toBe(true);
  });

  it('is zero for an empty document', () => {
    const totals = documentTotals([]);
    expect(totals.net.toFixed(2)).toBe('0.00');
    expect(totals.gross.toFixed(2)).toBe('0.00');
  });
});

describe('labourAmount', () => {
  it('prices part hours pro rata', () => {
    expect(labourAmount(90, '60.00').toFixed(2)).toBe('90.00');
    expect(labourAmount(20, '45.00').toFixed(2)).toBe('15.00');
  });

  it('applies the minimum chargeable period to a short callout', () => {
    expect(labourAmount(10, '60.00', 60).toFixed(2)).toBe('60.00');
  });

  it('does not reduce a long visit to the minimum', () => {
    expect(labourAmount(180, '60.00', 60).toFixed(2)).toBe('180.00');
  });
});

describe('margin', () => {
  it('reports profit and percentage of revenue', () => {
    const m = margin('400.00', '1000.00');
    expect(m.profit.toFixed(2)).toBe('600.00');
    expect(m.marginPercent?.toFixed(2)).toBe('60.00');
  });

  it('reports a negative margin rather than hiding it', () => {
    const m = margin('1200.00', '1000.00');
    expect(m.profit.toFixed(2)).toBe('-200.00');
    expect(m.marginPercent?.toFixed(2)).toBe('-20.00');
  });

  it('returns null rather than dividing by zero revenue', () => {
    expect(margin('100.00', '0.00').marginPercent).toBeNull();
  });
});

describe('formatMoney', () => {
  it('formats sterling', () => {
    expect(formatMoney('1234.5')).toBe('£1,234.50');
  });
});
