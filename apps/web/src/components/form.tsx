/**
 * The shared form vocabulary.
 *
 * One definition of what an input looks like, so a new screen cannot drift from the
 * design language by retyping a class list.
 */

export const field =
  'rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-2.5 text-sm outline-none focus:border-[var(--color-accent)]';

export function FormRow({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label className="label" {...(htmlFor === undefined ? {} : { htmlFor })}>
        {label}
      </label>
      {children}
      {hint !== undefined && (
        <p className="text-xs text-[var(--color-ink-muted)]">{hint}</p>
      )}
    </div>
  );
}

/** Feedback after a save. Quiet on success; the accent is reserved for actions. */
export function FormBanner({ state }: { state: { ok: boolean; error?: string } | undefined }) {
  if (state === undefined) return null;
  return (
    <p
      role="status"
      className={`text-sm ${state.ok ? 'text-[var(--color-met)]' : 'text-[var(--color-breached)]'}`}
    >
      {state.ok ? 'Saved.' : state.error ?? 'Something went wrong.'}
    </p>
  );
}

export function SubmitButton({
  pending,
  label,
  pendingLabel = 'Saving…',
}: {
  pending: boolean;
  label: string;
  /** What the button says while the action runs. Most forms save; some do not. */
  pendingLabel?: string;
}) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="self-start rounded-full bg-[var(--color-accent)] px-6 py-2.5 text-sm text-white transition-opacity disabled:opacity-50"
    >
      {pending ? pendingLabel : label}
    </button>
  );
}
