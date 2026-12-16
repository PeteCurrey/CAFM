import { describe, expect, it } from 'vitest';
import {
  deriveCostLines, labourCostLines, summariseCosts, type ExpenseInput, type PartUsageInput,
  type SupplierInvoiceInput, type TimeEntryInput,
} from '../../src/domain/costing.js';

const onSite = (over: Partial<TimeEntryInput> = {}): TimeEntryInput => ({
  id: 'te-1', kind: 'ON_SITE', minutes: 120, costPerHour: '28.00', sellPerHour: '65.00',
  isBillable: true, startedAt: new Date('2026-01-08T09:00:00Z'), trade: 'electrician', ...over,
});

describe('labourCostLines', () => {
  it('costs and charges on-site time at the snapshotted rates', () => {
    const [line] = labourCostLines([onSite()]);
    expect(line!.category).toBe('LABOUR');
    expect(line!.costAmount.toFixed(2)).toBe('56.00');
    expect(line!.chargeAmount.toFixed(2)).toBe('130.00');
  });

  it('costs travel but does not charge it', () => {
    // Most FM contracts price a callout inclusive of travel. Charging it separately is
    // the fastest route to a disputed invoice, so travel is cost-only by default.
    const [line] = labourCostLines([onSite({ kind: 'TRAVEL', minutes: 45 })]);
    expect(line!.category).toBe('TRAVEL');
    expect(line!.costAmount.toFixed(2)).toBe('21.00');
    expect(line!.chargeAmount.toFixed(2)).toBe('0.00');
    expect(line!.isBillable).toBe(false);
  });

  it('charges nothing for non-billable time but still carries the cost', () => {
    const [line] = labourCostLines([onSite({ isBillable: false })]);
    expect(line!.costAmount.toFixed(2)).toBe('56.00');
    expect(line!.chargeAmount.toFixed(2)).toBe('0.00');
  });

  it('applies a minimum chargeable period to a short attendance', () => {
    const [line] = labourCostLines([onSite({ minutes: 15, minimumMinutes: 60 })]);
    expect(line!.costAmount.toFixed(2)).toBe('7.00');
    expect(line!.chargeAmount.toFixed(2)).toBe('65.00');
  });

  it('produces exactly one line per time entry, so the ledger cannot double-count', () => {
    const lines = labourCostLines([onSite(), onSite({ id: 'te-2' })]);
    expect(lines).toHaveLength(2);
    expect(new Set(lines.map((l) => l.sourceId)).size).toBe(2);
    expect(lines.every((l) => l.sourceType === 'TimeEntry')).toBe(true);
  });
});

describe('deriveCostLines and summariseCosts', () => {
  const timeEntries: TimeEntryInput[] = [
    onSite(),
    onSite({ id: 'te-2', kind: 'TRAVEL', minutes: 60, costPerHour: '28.00' }),
  ];
  const partUsages: PartUsageInput[] = [{
    id: 'pu-1', description: 'Contactor 32A', quantity: '2', unitCost: '18.50',
    unitSell: '41.00', createdAt: new Date('2026-01-08T10:00:00Z'),
  }];
  const expenses: ExpenseInput[] = [{
    id: 'ex-1', category: 'Parking', description: 'City centre', netAmount: '14.00',
    isRechargeable: false, rechargeAmount: null, incurredOn: new Date('2026-01-08T09:00:00Z'),
  }];
  const supplierInvoices: SupplierInvoiceInput[] = [{
    id: 'si-1', externalRef: 'INV-9001', netTotal: '250.00', markupPercent: '15',
    invoicedOn: new Date('2026-01-09T00:00:00Z'), isSubcontractor: true,
  }];

  it('derives one line per source row', () => {
    const lines = deriveCostLines({ timeEntries, partUsages, expenses, supplierInvoices });
    expect(lines).toHaveLength(5);
  });

  it('rolls cost and revenue up to a margin that reconciles', () => {
    const s = summariseCosts(deriveCostLines({ timeEntries, partUsages, expenses, supplierInvoices }));

    // Cost: labour 56.00 + travel 28.00 + parts 37.00 + parking 14.00 + subbie 250.00
    expect(s.cost.toFixed(2)).toBe('385.00');
    // Revenue: labour 130.00 + parts 82.00 + subbie 287.50 (travel and parking not charged)
    expect(s.revenue.toFixed(2)).toBe('499.50');
    expect(s.profit.toFixed(2)).toBe('114.50');
    expect(s.marginPercent?.toFixed(2)).toBe('22.92');

    // The property that matters: cost + profit === revenue, exactly.
    expect(s.cost.plus(s.profit).equals(s.revenue)).toBe(true);
  });

  it('breaks cost down by category', () => {
    const s = summariseCosts(deriveCostLines({ timeEntries, partUsages, expenses, supplierInvoices }));
    expect(s.byCategory.LABOUR.toFixed(2)).toBe('56.00');
    expect(s.byCategory.TRAVEL.toFixed(2)).toBe('28.00');
    expect(s.byCategory.MATERIALS.toFixed(2)).toBe('37.00');
    expect(s.byCategory.SUBCONTRACTOR.toFixed(2)).toBe('250.00');
    expect(s.byCategory.EXPENSE.toFixed(2)).toBe('14.00');
  });

  it('surfaces cost that cannot be passed on', () => {
    const s = summariseCosts(deriveCostLines({ timeEntries, expenses }));
    // Travel 28.00 + parking 14.00.
    expect(s.unbillableCost.toFixed(2)).toBe('42.00');
  });

  it('reports a loss-making job as loss-making', () => {
    const s = summariseCosts(deriveCostLines({
      timeEntries: [onSite({ minutes: 600, sellPerHour: '20.00' })],
      supplierInvoices: [{ id: 'si-2', externalRef: 'X', netTotal: '900.00', invoicedOn: new Date(), isSubcontractor: true }],
    }));
    expect(s.profit.isNegative()).toBe(true);
  });

  it('is zero for a job with nothing booked to it', () => {
    const s = summariseCosts(deriveCostLines({}));
    expect(s.cost.toFixed(2)).toBe('0.00');
    expect(s.revenue.toFixed(2)).toBe('0.00');
    expect(s.marginPercent).toBeNull();
  });

  it('recharges an expense at the agreed amount, not its cost', () => {
    const s = summariseCosts(deriveCostLines({
      expenses: [{
        id: 'ex-2', category: 'Hire', description: 'Scissor lift', netAmount: '180.00',
        isRechargeable: true, rechargeAmount: '240.00', incurredOn: new Date(),
      }],
    }));
    expect(s.cost.toFixed(2)).toBe('180.00');
    expect(s.revenue.toFixed(2)).toBe('240.00');
  });
});
