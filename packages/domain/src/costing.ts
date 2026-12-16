import { Decimal } from 'decimal.js';
import { labourAmount, margin, round2, sum, ZERO, type Margin, type Money } from './money.js';

/**
 * Job costing.
 *
 * Every cost on a job becomes exactly one cost line, whatever its origin, so margin is a
 * property of the data rather than a figure someone types into a spreadsheet. The
 * `sourceType`/`sourceId` pair makes the ledger rebuildable and reconcilable: a time entry
 * can only ever produce one labour line.
 */

export type CostCategory =
  | 'LABOUR'
  | 'TRAVEL'
  | 'MATERIALS'
  | 'SUBCONTRACTOR'
  | 'EXPENSE'
  | 'OTHER';

export interface DraftCostLine {
  category: CostCategory;
  description: string;
  costAmount: Money;
  chargeAmount: Money;
  isBillable: boolean;
  sourceType: string;
  sourceId: string;
  incurredOn: Date;
}

export interface TimeEntryInput {
  id: string;
  kind: 'TRAVEL' | 'ON_SITE' | 'WORKSHOP' | 'WAITING';
  minutes: number;
  costPerHour: Decimal.Value | null;
  sellPerHour: Decimal.Value | null;
  isBillable: boolean;
  startedAt: Date;
  trade?: string | null;
  minimumMinutes?: number;
}

export interface PartUsageInput {
  id: string;
  description: string;
  quantity: Decimal.Value;
  unitCost: Decimal.Value;
  unitSell: Decimal.Value;
  createdAt: Date;
}

export interface ExpenseInput {
  id: string;
  category: string;
  description: string;
  netAmount: Decimal.Value;
  isRechargeable: boolean;
  rechargeAmount: Decimal.Value | null;
  incurredOn: Date;
}

export interface SupplierInvoiceInput {
  id: string;
  externalRef: string;
  netTotal: Decimal.Value;
  /** Uplift applied when recharging a subcontractor's invoice, as a percentage. */
  markupPercent?: Decimal.Value;
  invoicedOn: Date;
  isSubcontractor: boolean;
}

/**
 * Travel is costed but is usually not charged: most FM contracts price a callout
 * inclusive of travel, and charging it separately is the fastest way to a disputed
 * invoice. It stays visible as a cost so that utilisation and true margin are honest.
 */
export function labourCostLines(entries: readonly TimeEntryInput[]): DraftCostLine[] {
  return entries.map((e) => {
    const isTravel = e.kind === 'TRAVEL';
    const cost = e.costPerHour ? labourAmount(e.minutes, e.costPerHour) : ZERO;
    const charge =
      e.isBillable && !isTravel && e.sellPerHour
        ? labourAmount(e.minutes, e.sellPerHour, e.minimumMinutes ?? 0)
        : ZERO;

    return {
      category: isTravel ? 'TRAVEL' : 'LABOUR',
      description: `${e.trade ?? 'Labour'} — ${e.kind.toLowerCase().replace('_', ' ')} (${e.minutes} min)`,
      costAmount: cost,
      chargeAmount: charge,
      isBillable: e.isBillable && !isTravel,
      sourceType: 'TimeEntry',
      sourceId: e.id,
      incurredOn: e.startedAt,
    };
  });
}

export function partsCostLines(usages: readonly PartUsageInput[]): DraftCostLine[] {
  return usages.map((u) => ({
    category: 'MATERIALS',
    description: u.description,
    costAmount: round2(new Decimal(u.quantity).times(u.unitCost)),
    chargeAmount: round2(new Decimal(u.quantity).times(u.unitSell)),
    isBillable: true,
    sourceType: 'PartUsage',
    sourceId: u.id,
    incurredOn: u.createdAt,
  }));
}

export function expenseCostLines(expenses: readonly ExpenseInput[]): DraftCostLine[] {
  return expenses.map((e) => ({
    category: 'EXPENSE',
    description: `${e.category}: ${e.description}`,
    costAmount: round2(e.netAmount),
    chargeAmount: e.isRechargeable ? round2(e.rechargeAmount ?? e.netAmount) : ZERO,
    isBillable: e.isRechargeable,
    sourceType: 'Expense',
    sourceId: e.id,
    incurredOn: e.incurredOn,
  }));
}

export function supplierCostLines(invoices: readonly SupplierInvoiceInput[]): DraftCostLine[] {
  return invoices.map((i) => {
    const cost = round2(i.netTotal);
    const uplift = new Decimal(i.markupPercent ?? 0).dividedBy(100).plus(1);
    return {
      category: i.isSubcontractor ? 'SUBCONTRACTOR' : 'MATERIALS',
      description: `Supplier invoice ${i.externalRef}`,
      costAmount: cost,
      chargeAmount: round2(cost.times(uplift)),
      isBillable: true,
      sourceType: 'SupplierInvoice',
      sourceId: i.id,
      incurredOn: i.invoicedOn,
    };
  });
}

export interface JobCostInputs {
  timeEntries?: readonly TimeEntryInput[];
  partUsages?: readonly PartUsageInput[];
  expenses?: readonly ExpenseInput[];
  supplierInvoices?: readonly SupplierInvoiceInput[];
}

/** Every cost line a job's source rows imply. Deterministic: same input, same output. */
export function deriveCostLines(inputs: JobCostInputs): DraftCostLine[] {
  return [
    ...labourCostLines(inputs.timeEntries ?? []),
    ...partsCostLines(inputs.partUsages ?? []),
    ...expenseCostLines(inputs.expenses ?? []),
    ...supplierCostLines(inputs.supplierInvoices ?? []),
  ];
}

export interface JobCostSummary extends Margin {
  byCategory: Record<CostCategory, Money>;
  /** What may be invoiced: the billable charge total. */
  billableTotal: Money;
  /** Costs carried that cannot be passed on. Watch this figure. */
  unbillableCost: Money;
}

export function summariseCosts(lines: readonly DraftCostLine[]): JobCostSummary {
  const byCategory: Record<CostCategory, Money> = {
    LABOUR: ZERO, TRAVEL: ZERO, MATERIALS: ZERO, SUBCONTRACTOR: ZERO, EXPENSE: ZERO, OTHER: ZERO,
  };

  for (const line of lines) {
    byCategory[line.category] = byCategory[line.category].plus(line.costAmount);
  }

  const cost = sum(lines.map((l) => l.costAmount));
  const billableTotal = sum(lines.filter((l) => l.isBillable).map((l) => l.chargeAmount));
  const unbillableCost = sum(lines.filter((l) => !l.isBillable).map((l) => l.costAmount));

  return { ...margin(cost, billableTotal), byCategory, billableTotal, unbillableCost };
}
