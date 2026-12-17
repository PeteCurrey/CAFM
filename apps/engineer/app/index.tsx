import { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { SyncState } from '@cafm/sync';
import type { HandsetVisit } from '@cafm/domain/handset';
import { SessionExpired, currentIdentity, type Identity } from '../src/auth/identity';
import { leaveHandset } from '../src/auth/handover';
import { prunePhotos } from '../src/work/evidence';
import { preferredTransport, transportName } from '../src/scanning/capability';
import { syncEngine } from '../src/sync/client';
import { cachedVisits } from '../src/work/mirror';
import { pullWork } from '../src/work/pull';
import { colour, radius, space, weight } from '../src/theme';

/**
 * The engineer's day, and whether the handset has managed to send it.
 *
 * Every visit shown is read from the local mirror, never from a response. That is the
 * whole design: a pull writes to the database and the screen reads from it, so the list
 * behaves the same in a van with four bars and in a basement with none. The sync state
 * sits alongside it because an engineer should never have to guess whether their
 * afternoon's work is safe — the count comes off the queue on disk, so it is the truth
 * rather than an optimistic flag.
 *
 * It also reports what this build can scan with, which on a Zebra handset is the first
 * thing to check when a trigger does nothing.
 *
 * It is the gate too. There is no signed-out state of this screen: with no token in the
 * keychain it goes straight to sign-in, and a 401 from the server — which means the
 * session was revoked, not that the network is bad — sends it back there as well.
 */
export default function Today() {
  const router = useRouter();
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [visits, setVisits] = useState<HandsetVisit[] | null>(null);
  const [state, setState] = useState<SyncState | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const readLocal = useCallback(async () => {
    try {
      setVisits(await cachedVisits());
      setState(await (await syncEngine()).state());
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not open the local store');
    }
  }, []);

  // Leaving the keychain read and the mirror read in one effect keeps the signed-out case
  // from flashing a day of visits: `identity` is null until it is known, and the screen
  // renders nothing but the gate until then.
  const gate = useCallback(async () => {
    const who = await currentIdentity();
    if (who === null) {
      router.replace('/sign-in');
      return false;
    }
    setIdentity(who);
    return true;
  }, [router]);

  // Re-read whenever this screen comes forward. Returning from a visit means the queue
  // has changed, and a count that still said "everything is sent" would be a lie the
  // engineer has no way to correct.
  useFocusEffect(
    useCallback(() => {
      void (async () => {
        if (await gate()) await readLocal();
      })();
    }, [gate, readLocal]),
  );

  const sync = useCallback(async () => {
    setBusy(true);
    let failure: string | null = null;
    try {
      const engine = await syncEngine();
      // A reconnect is new information: anything waiting out a backoff becomes due.
      await engine.resume();
      await engine.flush();
    } catch (error) {
      failure = error instanceof Error ? error.message : 'Could not send your work';
    }

    try {
      // Pulled even when the push failed. The two directions fail independently, and an
      // engineer who cannot send yesterday's paperwork still needs this morning's jobs.
      await pullWork();
    } catch (error) {
      if (error instanceof SessionExpired) {
        // Deliberately not wiping the mirror here: `leaveHandset` refuses while work is
        // unsent, and a revoked session must not become a way to lose it silently. The
        // engineer signs in again and the queue flushes.
        setBusy(false);
        router.replace('/sign-in');
        return;
      }
      failure ??= error instanceof Error ? error.message : 'Could not read your work';
    }

    // After the flush, not before: a photograph whose upload entry has just gone is a
    // photograph the office has, and its copy on this handset is now dead weight on a
    // device that will be asked for another fortnight of them.
    try {
      await prunePhotos();
    } catch {
      // Disk housekeeping is never worth failing a sync over, and the engineer has
      // nothing to do about it. The files are tried again on the next sync.
    }

    await readLocal();
    setProblem(failure);
    setBusy(false);
  }, [readLocal, router]);

  const leave = useCallback(async () => {
    const outcome = await leaveHandset();
    if (outcome.ok) {
      router.replace('/sign-in');
    } else {
      setProblem(outcome.message);
    }
  }, [router]);

  const pending = state?.pending ?? 0;
  const parked = state?.parked ?? 0;
  const transport = preferredTransport();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={busy} onRefresh={sync} tintColor={colour.inkFaint} />
      }
    >
      <View style={styles.card}>
        <Text style={styles.label}>Work waiting to send</Text>
        <Text style={styles.headline}>
          {state === null ? '—' : pending === 0 ? 'Everything is sent' : `${pending} waiting`}
        </Text>
        {parked > 0 ? (
          <Text style={styles.parked}>
            {parked === 1 ? '1 item needs attention' : `${parked} items need attention`}
          </Text>
        ) : null}
      </View>

      {state?.streams.map((stream) => (
        <View key={stream.stream} style={styles.card}>
          <Text style={styles.label}>Unsent</Text>
          <Text style={styles.reference}>{stream.stream}</Text>
          <Text style={styles.detail}>
            {stream.pending === 1 ? '1 item' : `${stream.pending} items`}
            {stream.oldestOccurredAt ? ` · oldest ${shortTime(stream.oldestOccurredAt)}` : ''}
          </Text>
          {stream.rejection ? (
            <Text style={styles.rejection}>{stream.rejection.message}</Text>
          ) : stream.lastError ? (
            <Text style={styles.detail}>{stream.lastError}</Text>
          ) : null}
        </View>
      ))}

      <Text style={styles.heading}>
        {visits === null
          ? 'Your work'
          : visits.length === 0
            ? 'No work on this device'
            : visits.length === 1
              ? '1 visit'
              : `${visits.length} visits`}
      </Text>

      {visits?.length === 0 ? (
        <View style={styles.card}>
          <Text style={styles.detail}>
            Nothing has been assigned to you, or this handset has not synced yet. Pull down
            to check.
          </Text>
        </View>
      ) : null}

      {visits?.map((visit) => (
        <Pressable
          key={visit.id}
          accessibilityRole="button"
          onPress={() => router.push(`/visit/${visit.id}`)}
          style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
        >
          <View style={styles.row}>
            <Text style={styles.reference}>{visit.job.reference}</Text>
            <Text style={styles.when}>{plannedFor(visit)}</Text>
          </View>
          <Text style={styles.title}>{visit.job.title}</Text>
          <Text style={styles.detail}>
            {visit.site.name} · {visit.site.postcode}
          </Text>
          <Text style={styles.label}>{priorityWords(visit.job.priority)}</Text>
          {visit.tasks.length > 0 ? (
            <Text style={styles.detail}>
              {outstanding(visit)} of {visit.tasks.length} tasks outstanding
            </Text>
          ) : null}
        </Pressable>
      ))}

      <View style={styles.card}>
        <Text style={styles.label}>Scanning with</Text>
        <Text style={styles.reference}>
          {transport === null ? 'Nothing available' : transportName(transport)}
        </Text>
        <Text style={styles.detail}>
          {transport === 'MANUAL'
            ? 'Trigger, tap and camera arrive with their native modules.'
            : 'Fastest source this handset reports.'}
        </Text>
      </View>

      {problem ? (
        <View style={styles.card}>
          <Text style={styles.label}>Last sync</Text>
          <Text style={styles.detail}>{problem}</Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        onPress={sync}
        disabled={busy}
        style={({ pressed }) => [styles.button, (pressed || busy) && styles.buttonPressed]}
      >
        {busy ? (
          <ActivityIndicator color={colour.surfaceRaised} />
        ) : (
          <Text style={styles.buttonLabel}>Sync now</Text>
        )}
      </Pressable>

      <View style={styles.card}>
        <Text style={styles.label}>Signed in as</Text>
        <Text style={styles.reference}>{identity?.email ?? '—'}</Text>
        <Text style={styles.detail}>
          Signing out clears this handset. It is refused while anything is still waiting to
          send.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void leave()}
          disabled={busy}
          style={({ pressed }) => [styles.quiet, pressed && styles.buttonPressed]}
        >
          <Text style={styles.quietLabel}>Sign out</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

function outstanding(visit: HandsetVisit): number {
  return visit.tasks.filter(
    (task) => task.status !== 'COMPLETED' && task.status !== 'SKIPPED',
  ).length;
}

/** Unscheduled work says so, rather than showing a date it does not have. */
function plannedFor(visit: HandsetVisit): string {
  if (visit.plannedStartAt === null) return 'Unscheduled';
  const at = new Date(visit.plannedStartAt);
  if (Number.isNaN(at.getTime())) return '';
  const today = new Date();
  const sameDay =
    at.getFullYear() === today.getFullYear() &&
    at.getMonth() === today.getMonth() &&
    at.getDate() === today.getDate();
  return sameDay
    ? at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

const PRIORITY_WORDS: Record<HandsetVisit['job']['priority'], string> = {
  P1_EMERGENCY: 'Emergency',
  P2_URGENT: 'Urgent',
  P3_ROUTINE: 'Routine',
  P4_PLANNED: 'Planned',
};

function priorityWords(priority: HandsetVisit['job']['priority']): string {
  return PRIORITY_WORDS[priority];
}

function shortTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.surface },
  content: { padding: space.md, gap: space.md },
  card: {
    backgroundColor: colour.surfaceRaised,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    padding: space.md,
    gap: space.xs,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  label: {
    color: colour.inkFaint,
    fontSize: 11,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    fontWeight: weight.regular,
  },
  heading: {
    color: colour.inkMuted,
    fontSize: 11,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    fontWeight: weight.regular,
    marginTop: space.sm,
  },
  headline: { color: colour.ink, fontSize: 28, fontWeight: weight.light },
  title: { color: colour.ink, fontSize: 18, fontWeight: weight.light },
  reference: { color: colour.accent, fontSize: 15, fontWeight: weight.regular },
  when: { color: colour.inkMuted, fontSize: 14, fontWeight: weight.regular },
  detail: { color: colour.inkMuted, fontSize: 14, fontWeight: weight.light },
  parked: { color: colour.atRisk, fontSize: 14, fontWeight: weight.regular },
  rejection: { color: colour.breached, fontSize: 14, fontWeight: weight.regular },
  button: {
    backgroundColor: colour.accent,
    borderRadius: radius.control,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  // Quiet, because the accent is reserved for the action an engineer is meant to take.
  // Signing out is not one of them.
  quiet: {
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: space.md,
  },
  quietLabel: { color: colour.inkMuted, fontSize: 15, fontWeight: weight.regular },
  cardPressed: { opacity: 0.9 },
  buttonPressed: { opacity: 0.85 },
  buttonLabel: { color: colour.surfaceRaised, fontSize: 16, fontWeight: weight.medium },
});
