import type { ReactNode } from 'react';

interface TableCardProps {
  /**
   * The width below which the table scrolls rather than crushes its columns. A wide table
   * in a narrow viewport has to give somewhere: without this it silently clips, because
   * the card rounds its corners and so must hide its overflow.
   */
  minWidth: `min-w-[${string}]`;
  children: ReactNode;
}

/**
 * A table in a card.
 *
 * The rounding lives on the outer element and the scrolling on the inner one, which is the
 * only arrangement that gives both: an element cannot round its corners without hiding its
 * overflow, and hiding the overflow is what cuts the last column off.
 */
export function TableCard({ minWidth, children }: TableCardProps) {
  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]">
      <div className="overflow-x-auto">
        <table className={`w-full border-collapse text-sm ${minWidth}`}>{children}</table>
      </div>
    </div>
  );
}
