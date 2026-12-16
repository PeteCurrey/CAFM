import type { SlaState } from '@cafm/domain/coverage';

/**
 * The visual vocabulary of the board.
 *
 * Priority and SLA state are the two things an operator reads at a glance, so they get one
 * shape each and never borrow each other's. Priority is a dot and a letter — quiet until
 * you look for it. SLA state is a pill, tinted rather than filled, except when it is
 * breached, which is the one thing in this interface allowed to be loud.
 *
 * Hue is defined once in `globals.css`. Nothing here invents a colour.
 */

const PRIORITY_LABEL: Record<string, string> = {
  P1_EMERGENCY: 'P1',
  P2_URGENT: 'P2',
  P3_ROUTINE: 'P3',
  P4_PLANNED: 'P4',
};

const PRIORITY_COLOUR: Record<string, string> = {
  P1_EMERGENCY: 'var(--color-p1)',
  P2_URGENT: 'var(--color-p2)',
  P3_ROUTINE: 'var(--color-p3)',
  P4_PLANNED: 'var(--color-p4)',
};

const PRIORITY_TITLE: Record<string, string> = {
  P1_EMERGENCY: 'P1 — emergency',
  P2_URGENT: 'P2 — urgent',
  P3_ROUTINE: 'P3 — routine',
  P4_PLANNED: 'P4 — planned',
};

export function PriorityBadge({ priority }: { priority: string }) {
  const colour = PRIORITY_COLOUR[priority] ?? 'var(--color-p4)';
  return (
    <span
      className="data inline-flex items-center gap-1.5 text-xs text-[var(--color-ink-muted)]"
      title={PRIORITY_TITLE[priority] ?? priority}
    >
      <span
        aria-hidden
        className="inline-block size-1.5 shrink-0 rounded-full"
        style={{ background: colour }}
      />
      {PRIORITY_LABEL[priority] ?? priority}
    </span>
  );
}

const SLA_COLOUR: Record<SlaState, string> = {
  BREACHED: 'var(--color-breached)',
  AT_RISK: 'var(--color-at-risk)',
  MET: 'var(--color-met)',
  PENDING: 'var(--color-ink-faint)',
  NOT_APPLICABLE: 'var(--color-ink-faint)',
};

const SLA_LABEL: Record<SlaState, string> = {
  BREACHED: 'Breached',
  AT_RISK: 'At risk',
  MET: 'Met',
  PENDING: 'On time',
  NOT_APPLICABLE: '—',
};

export function SlaBadge({ state, label }: { state: SlaState; label?: string }) {
  const colour = SLA_COLOUR[state];
  const text = label ?? SLA_LABEL[state];

  // No contractual target applies. An empty pill reads as "something is missing here";
  // a dash reads as "nothing is owed", which is what it means.
  if (state === 'NOT_APPLICABLE' && !label) {
    return <span className="text-sm text-[var(--color-ink-faint)]" title="No contractual target">—</span>;
  }

  if (state === 'BREACHED') {
    return (
      <span
        className="inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs text-white"
        style={{ background: colour }}
      >
        {text}
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs"
      style={{ borderColor: 'var(--color-line)', color: colour }}
    >
      <span aria-hidden className="inline-block size-1.5 rounded-full" style={{ background: colour }} />
      {text}
    </span>
  );
}

const STATUS_LABEL: Record<string, string> = {
  OPEN: 'Open',
  ACKNOWLEDGED: 'Acknowledged',
  SCHEDULED: 'Scheduled',
  IN_PROGRESS: 'In progress',
  ON_HOLD: 'On hold',
  COMPLETED: 'Completed',
  APPROVED: 'Approved',
  INVOICED: 'Invoiced',
  CANCELLED: 'Cancelled',
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status.replace(/_/g, ' ').toLowerCase();
}

export function StatusPill({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-[var(--color-line)] px-2.5 py-0.5 text-xs text-[var(--color-ink-muted)]">
      {statusLabel(status)}
    </span>
  );
}

/** A label above a value. The reference's "Depart By:" — extra-light, tracked, quiet. */
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="label">{label}</span>
      <span className="text-sm">{children}</span>
    </div>
  );
}

/** A white card on the canvas: hairline border, large radius, no shadow. */
export function Card({
  children, className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] ${className}`}
    >
      {children}
    </div>
  );
}
