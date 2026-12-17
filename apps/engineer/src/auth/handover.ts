import { syncEngine } from '../sync/client';
import { workMirror } from '../work/mirror';
import { signOut } from './identity';

/**
 * Handing the handset to someone else.
 *
 * Signing out is not just forgetting a token: the mirror on this device holds another
 * engineer's assignments, which include client site access notes, and the outbox holds
 * work nobody else can re-enter. So this refuses while anything is unsent.
 *
 * That refusal is the point, not an inconvenience. An engineer who signs out on a
 * forecourt with no signal and hands the phone to a colleague would otherwise take a
 * morning of attendance times, task outcomes and photographs with them — and the first
 * anyone would know is a certificate that cannot be issued. Nothing in this app can
 * recover that, so the only safe answer is not to allow it.
 */
export type Handover = { ok: true } | { ok: false; message: string };

export async function leaveHandset(): Promise<Handover> {
  const engine = await syncEngine();
  const state = await engine.state();
  const unsent = state.pending + state.parked;

  if (unsent > 0) {
    return {
      ok: false,
      message:
        unsent === 1
          ? '1 item has not reached the office yet. Send it before signing out.'
          : `${unsent} items have not reached the office yet. Send them before signing out.`,
    };
  }

  await signOut();

  // Only once the queue is empty. A pull replaces mirrored records wholesale, so the next
  // engineer to sign in gets their own day from the server; what must not happen is the
  // gap between sign-in and the first pull showing them the last engineer's visits.
  await (await workMirror()).clear();

  return { ok: true };
}
