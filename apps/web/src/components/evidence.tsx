import type { EvidenceItem } from '../server/queries/evidence';
import { formatInstant } from './time';

/**
 * The photographs behind a job.
 *
 * A grid of thumbnails, each a link to the full image rather than a lightbox: a client
 * arguing about what was found on site wants the file, and a URL they can open is worth
 * more than a modal they cannot. Every image is served by `/api/evidence/[id]`, which
 * checks the permission again — a thumbnail is not an access grant.
 *
 * Non-images are listed rather than shown. A PDF rendered as a broken image is worse
 * than a line of text saying there is a PDF.
 */
export function EvidenceGrid({
  items,
  timezone,
}: {
  items: readonly EvidenceItem[];
  timezone: string;
}) {
  if (items.length === 0) {
    return (
      <p className="rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-10 text-center text-sm text-[var(--color-ink-muted)]">
        Nothing filed yet. Photographs taken on a handset appear here once it has signal.
      </p>
    );
  }

  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((item) => (
        <li
          key={item.id}
          className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)]"
        >
          <a href={`/api/evidence/${item.id}`} target="_blank" rel="noreferrer">
            {item.mimeType.startsWith('image/') ? (
              // Deliberately not next/image: these are private, per-tenant files behind a
              // permission check, and the optimiser would put a derivative of each one in
              // a shared cache keyed only by URL.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/evidence/${item.id}`}
                alt={item.caption ?? describe(item)}
                loading="lazy"
                className="aspect-square w-full bg-[var(--color-surface-sunken)] object-cover"
              />
            ) : (
              <span className="flex aspect-square w-full items-center justify-center bg-[var(--color-surface-sunken)] text-xs text-[var(--color-ink-muted)]">
                {item.mimeType}
              </span>
            )}
          </a>
          <div className="flex flex-col gap-0.5 px-3 py-2">
            <span className="label">{describe(item)}</span>
            <span className="data text-xs text-[var(--color-ink-muted)]">
              {formatInstant(item.capturedAt ?? item.uploadedAt, timezone)}
            </span>
            {item.caption ? <span className="text-xs">{item.caption}</span> : null}
            {item.uploadedByName ? (
              <span className="text-xs text-[var(--color-ink-muted)]">
                {item.uploadedByName}
              </span>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** What this is of, in the fewest words that are still useful on a grid. */
function describe(item: EvidenceItem): string {
  if (item.taskTitle !== null) return item.taskTitle;
  if (item.visitSequence !== null) return `Visit ${item.visitSequence}`;
  return item.kind.toLowerCase();
}
