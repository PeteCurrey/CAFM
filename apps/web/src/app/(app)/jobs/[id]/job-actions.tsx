'use client';

import { useActionState, useId, useState } from 'react';
import {
  acknowledgeJobAction,
  cancelJobAction,
  changePriorityAction,
  endClockStopAction,
  scheduleVisitAction,
  startClockStopAction,
  type ActionResult,
} from './actions';
import {
  CLOCK_STOP_LABEL,
  CLOCK_STOP_REASONS,
  PRIORITIES,
  PRIORITY_LABEL,
} from '../../../../lib/vocabulary';

/**
 * The job's controls.
 *
 * Each is a plain form posting to a server action, so every one of them works before
 * JavaScript loads and none of them holds a copy of the job. `useActionState` adds the
 * pending state and the error message on top of markup that already functions without it.
 */


const pill =
  'rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-2 text-sm transition-colors hover:bg-[var(--color-hover)] disabled:opacity-50';
const accent =
  'rounded-full bg-[var(--color-accent)] px-5 py-2 text-sm text-white transition-opacity hover:opacity-90 disabled:opacity-50';
const field =
  'rounded-full border border-[var(--color-line)] bg-[var(--color-surface-raised)] px-4 py-2 text-sm outline-none focus:border-[var(--color-accent)]';

function Error({ state }: { state: ActionResult | undefined }) {
  if (!state || state.ok || !state.error) return null;
  return (
    <p role="alert" className="text-xs text-[var(--color-breached)]">
      {state.error}
    </p>
  );
}

export function AcknowledgeButton({ jobId }: { jobId: string }) {
  const [state, action, pending] = useActionState(acknowledgeJobAction, undefined);
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="jobId" value={jobId} />
      <button type="submit" className={accent} disabled={pending}>
        {pending ? 'Acknowledging…' : 'Acknowledge'}
      </button>
      <Error state={state} />
    </form>
  );
}

export function PriorityControl({ jobId, priority }: { jobId: string; priority: string }) {
  const [state, action, pending] = useActionState(changePriorityAction, undefined);
  const id = useId();

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="jobId" value={jobId} />
      <label className="label" htmlFor={id}>
        Priority
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <select id={id} name="priority" defaultValue={priority} className={field}>
          {PRIORITIES.map((value) => (
            <option key={value} value={value}>{PRIORITY_LABEL[value]}</option>
          ))}
        </select>
        <input
          type="text"
          name="reason"
          placeholder="Why (goes on the audit trail)"
          className={`${field} flex-1 min-w-48`}
        />
        <button type="submit" className={pill} disabled={pending}>
          {pending ? 'Saving…' : 'Change'}
        </button>
      </div>
      <p className="text-xs text-[var(--color-ink-muted)]">
        Changing priority recalculates every deadline from the contract&apos;s service level.
      </p>
      <Error state={state} />
    </form>
  );
}

export function ClockStopControl({
  jobId,
  openReasons,
}: {
  jobId: string;
  openReasons: string[];
}) {
  const [startState, startAction, starting] = useActionState(startClockStopAction, undefined);
  const [endState, endAction, ending] = useActionState(endClockStopAction, undefined);
  const id = useId();

  const available = CLOCK_STOP_REASONS.filter((reason) => !openReasons.includes(reason));

  return (
    <div className="flex flex-col gap-3">
      {openReasons.length > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="label">Running clock stops</span>
          {openReasons.map((reason) => (
            <form key={reason} action={endAction} className="flex items-center gap-2">
              <input type="hidden" name="jobId" value={jobId} />
              <input type="hidden" name="reason" value={reason} />
              <span className="flex-1 text-sm">
                {CLOCK_STOP_LABEL[reason as keyof typeof CLOCK_STOP_LABEL] ?? reason}
              </span>
              <button type="submit" className={pill} disabled={ending}>
                {ending ? 'Restarting…' : 'Restart clock'}
              </button>
            </form>
          ))}
          <Error state={endState} />
        </div>
      ) : null}

      {available.length > 0 ? (
        <form action={startAction} className="flex flex-col gap-2">
          <input type="hidden" name="jobId" value={jobId} />
          <label className="label" htmlFor={id}>
            Stop the clock
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <select id={id} name="reason" className={field}>
              {available.map((reason) => (
                <option key={reason} value={reason}>{CLOCK_STOP_LABEL[reason]}</option>
              ))}
            </select>
            <input
              type="text"
              name="note"
              placeholder="Note"
              className={`${field} flex-1 min-w-40`}
            />
            <button type="submit" className={pill} disabled={starting}>
              {starting ? 'Stopping…' : 'Stop'}
            </button>
          </div>
          <Error state={startState} />
        </form>
      ) : null}
    </div>
  );
}

export function ScheduleVisitControl({
  jobId,
  resources,
  defaultStart,
}: {
  jobId: string;
  resources: { id: string; name: string; kind: 'USER' | 'SUBCONTRACTOR' }[];
  /** `yyyy-MM-ddTHH:mm` in the organisation's timezone. */
  defaultStart: string;
}) {
  const [state, action, pending] = useActionState(scheduleVisitAction, undefined);
  const [open, setOpen] = useState(false);
  const startId = useId();
  const whoId = useId();

  if (!open) {
    return (
      <button type="button" className={accent} onClick={() => setOpen(true)}>
        Schedule a visit
      </button>
    );
  }

  return (
    <form
      action={action}
      className="flex flex-col gap-3 rounded-[var(--radius-card)] border border-[var(--color-line)] bg-[var(--color-surface-raised)] p-5"
    >
      <input type="hidden" name="jobId" value={jobId} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor={startId}>Starts</label>
          <input
            id={startId}
            type="datetime-local"
            name="plannedStartAt"
            defaultValue={defaultStart}
            required
            className={field}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor={`${startId}-dur`}>Minutes on site</label>
          <input
            id={`${startId}-dur`}
            type="number"
            name="durationMinutes"
            defaultValue={120}
            min={15}
            max={1440}
            step={15}
            className={`${field} w-32`}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor={whoId}>Who</label>
          <select id={whoId} name="assignee" className={field} defaultValue="">
            <option value="">Leave unassigned</option>
            {resources.map((r) => (
              <option
                key={`${r.kind}:${r.id}`}
                value={`${r.kind === 'USER' ? 'user' : 'sub'}:${r.id}`}
              >
                {r.name}
                {r.kind === 'SUBCONTRACTOR' ? ' (subcontractor)' : ''}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={accent} disabled={pending}>
          {pending ? 'Scheduling…' : 'Schedule'}
        </button>
        <button type="button" className={pill} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      <p className="text-xs text-[var(--color-ink-muted)]">
        Times are the site&apos;s. Competency and insurance are checked when the visit is saved,
        so an engineer without the right ticket will be refused here rather than on site.
      </p>
      <Error state={state} />
    </form>
  );
}

export function CancelJobControl({ jobId }: { jobId: string }) {
  const [state, action, pending] = useActionState(cancelJobAction, undefined);
  const [open, setOpen] = useState(false);
  const id = useId();

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs text-[var(--color-ink-muted)] underline-offset-2 hover:underline"
      >
        Cancel this job
      </button>
    );
  }

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="jobId" value={jobId} />
      <label className="label" htmlFor={id}>Reason for cancelling</label>
      <input id={id} type="text" name="reason" required className={field} />
      <div className="flex gap-2">
        <button type="submit" className={pill} disabled={pending}>
          {pending ? 'Cancelling…' : 'Cancel the job'}
        </button>
        <button type="button" className={pill} onClick={() => setOpen(false)}>
          Keep it
        </button>
      </div>
      <Error state={state} />
    </form>
  );
}
