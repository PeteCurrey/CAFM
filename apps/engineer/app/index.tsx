import { useCallback, useEffect, useState } from 'react';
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
import { preferredTransport, transportName } from '../src/scanning/capability';
import { syncEngine } from '../src/sync/client';
import { colour, radius, space, weight } from '../src/theme';

/**
 * What the handset is holding, and whether it has managed to send it.
 *
 * The blueprint asks for visible sync state, and this is it. An engineer should never
 * have to guess whether their afternoon is safe: the count is read from the queue on
 * disk, so it is the truth rather than an optimistic flag, and a job the server has
 * refused says why in words rather than turning into a silent retry.
 *
 * It also reports what this build can scan with, which on a Zebra handset is the first
 * thing to check when a trigger does nothing. Today every answer but typed entry is
 * "not in this build", and saying so plainly beats a scan button that silently fails.
 *
 * The job list belongs here too and is not built: there is no endpoint for a handset to
 * read its work from yet, only one to push work to. Inventing a screen full of mock
 * jobs would hide that.
 */
export default function Today() {
  const [state, setState] = useState<SyncState | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const engine = await syncEngine();
      setState(await engine.state());
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not open the queue');
    }
  }, []);

  useEffect(() => {
    // Reading the queue is a disk round-trip, so the state lands after an await rather
    // than during render — not the synchronous cascade this rule exists to catch. The
    // Suspense-and-cached-promise alternative is more machinery than one screen earns.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const sync = useCallback(async () => {
    setBusy(true);
    try {
      const engine = await syncEngine();
      // A reconnect is new information: anything waiting out a backoff becomes due.
      await engine.resume();
      await engine.flush();
      setState(await engine.state());
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not reach the server');
    } finally {
      setBusy(false);
    }
  }, []);

  const pending = state?.pending ?? 0;
  const parked = state?.parked ?? 0;
  const transport = preferredTransport();

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={sync} tintColor={colour.inkFaint} />}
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
          <Text style={styles.label}>Job</Text>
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
          <Text style={styles.label}>Could not sync</Text>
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
    </ScrollView>
  );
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
  label: {
    color: colour.inkFaint,
    fontSize: 11,
    letterSpacing: 1.1,
    textTransform: 'uppercase',
    fontWeight: weight.regular,
  },
  headline: { color: colour.ink, fontSize: 28, fontWeight: weight.light },
  reference: { color: colour.accent, fontSize: 15, fontWeight: weight.regular },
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
  buttonPressed: { opacity: 0.85 },
  buttonLabel: { color: colour.surfaceRaised, fontSize: 16, fontWeight: weight.medium },
});
