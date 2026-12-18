import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { HandsetTask, HandsetVisit, HandsetVisitOutcome } from '@cafm/domain';
import { corroborateArrival, formatMetres } from '@cafm/domain';
import {
  completeTask,
  completeVisit,
  recordArrival,
  skipTask,
  startTravel,
} from '../../src/work/actions';
import type { UnsentPhoto } from '../../src/work/evidence';
import { readVisit, type VisitView } from '../../src/work/visit';
import { colour, radius, space, weight } from '../../src/theme';

/**
 * One attendance: what to do, and the buttons that record having done it.
 *
 * Every action writes to the outbox and the screen re-reads it, so what an engineer sees
 * is the mirrored record with their own unsent work laid over it. Nothing here waits for
 * the server. The "not sent" marks are deliberately quiet rather than alarming: unsent is
 * the normal state of work done in a plant room, and an engineer who is told something is
 * wrong every time they complete a task will stop reading the warnings that matter.
 */
export default function Visit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const navigation = useNavigation();
  const router = useRouter();
  const [view, setView] = useState<VisitView | null>(null);
  const [missing, setMissing] = useState(false);
  const [notes, setNotes] = useState('');
  const [skipping, setSkipping] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await readVisit(id);
    if (next === null) {
      setMissing(true);
      return;
    }
    setView(next);
  }, [id]);

  // On focus, not on mount. Coming back from the camera is a return to this screen with
  // a new photograph in the queue, and a mount-only read would show the engineer the
  // list as it was before they took it.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  useEffect(() => {
    if (view) navigation.setOptions({ title: view.visit.job.reference });
  }, [navigation, view]);

  const act = useCallback(
    async (action: () => Promise<void>) => {
      await action();
      await refresh();
    },
    [refresh],
  );

  if (missing) {
    return (
      <View style={styles.screen}>
        <View style={[styles.card, { margin: space.md }]}>
          <Text style={styles.label}>Not on this device</Text>
          <Text style={styles.detail}>
            This visit is no longer assigned to you, or it has not synced yet. Pull down on
            Today to check.
          </Text>
        </View>
      </View>
    );
  }

  if (view === null) {
    return <View style={styles.screen} />;
  }

  const { visit, unsentTasks, unsentVisit, unsentPhotos, unsentSignature } = view;
  const done = visit.status === 'COMPLETED' || visit.status === 'ABORTED';

  const pad = () =>
    router.push({
      pathname: '/sign/[id]',
      params: { id: visit.id, jobReference: visit.job.reference },
    });

  const camera = (task?: HandsetTask) =>
    router.push({
      pathname: '/camera',
      params: {
        visitId: visit.id,
        ...(task === undefined ? {} : { taskId: task.id, taskTitle: task.title }),
      },
    });

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <Text style={styles.label}>{statusWords(visit.status)}</Text>
        <Text style={styles.title}>{visit.job.title}</Text>
        {visit.job.description ? (
          <Text style={styles.detail}>{visit.job.description}</Text>
        ) : null}
        {unsentVisit ? <Text style={styles.unsent}>Not sent yet</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Site</Text>
        <Text style={styles.title}>{visit.site.name}</Text>
        <Text style={styles.detail}>
          {[visit.site.addressLine1, visit.site.city, visit.site.postcode]
            .filter((line) => line !== null && line.length > 0)
            .join(', ')}
        </Text>
        {visit.arrivedAt !== null ? (
          <Text style={styles.detail}>{arrivalWords(visit)}</Text>
        ) : null}
        {visit.site.accessNotes ? (
          <>
            <Text style={styles.label}>Access</Text>
            <Text style={styles.access}>{visit.site.accessNotes}</Text>
          </>
        ) : null}
      </View>

      {!done ? (
        <View style={styles.actions}>
          {visit.status === 'PLANNED' || visit.status === 'DISPATCHED' ? (
            <Button label="On my way" onPress={() => act(() => startTravel(visit))} />
          ) : null}
          {visit.status !== 'ON_SITE' ? (
            <Button
              label="I'm on site"
              primary={visit.status === 'TRAVELLING'}
              onPress={() => act(() => recordArrival(visit))}
            />
          ) : null}
        </View>
      ) : null}

      {visit.tasks.length > 0 ? <Text style={styles.heading}>Tasks</Text> : null}
      {visit.tasks.map((task) => (
        <View key={task.id} style={styles.card}>
          <Text style={styles.detail}>{taskWords(task)}</Text>
          <Text style={styles.title}>{task.title}</Text>
          {task.instructions ? (
            <Text style={styles.detail}>{task.instructions}</Text>
          ) : null}
          {task.skippedReason ? (
            <Text style={styles.detail}>Not done: {task.skippedReason}</Text>
          ) : null}
          {unsentTasks.has(task.id) ? <Text style={styles.unsent}>Not sent yet</Text> : null}
          <PhotoLine
            onFile={task.evidenceCount}
            waiting={unsentPhotos.filter((photo) => photo.taskId === task.id).length}
          />
          {task.status !== 'COMPLETED' && task.status !== 'SKIPPED' ? (
            skipping === task.id ? (
              <>
                <Text style={styles.label}>Why not?</Text>
                <View style={styles.actions}>
                  {SKIP_REASONS.map((reason) => (
                    <Button
                      key={reason}
                      label={reason}
                      onPress={() => {
                        setSkipping(null);
                        void act(() => skipTask(visit, task.id, reason));
                      }}
                    />
                  ))}
                  <Button label="Back" onPress={() => setSkipping(null)} />
                </View>
              </>
            ) : (
              <View style={styles.actions}>
                <Button label="Done" onPress={() => act(() => completeTask(visit, task.id))} />
                <Button label="Can't do" onPress={() => setSkipping(task.id)} />
                <Button label="Photo" onPress={() => camera(task)} />
              </View>
            )
          ) : null}
        </View>
      ))}

      {visit.assets.length > 0 ? <Text style={styles.heading}>Plant</Text> : null}
      {visit.assets.map((asset) => (
        <View key={asset.id} style={styles.card}>
          <Text style={styles.label}>{asset.assetTag ?? asset.categoryCode}</Text>
          <Text style={styles.title}>{asset.name}</Text>
          <Text style={styles.detail}>
            {[asset.make, asset.model, asset.serialNumber]
              .filter((part) => part !== null && part.length > 0)
              .join(' · ') || 'No make or model recorded'}
          </Text>
          {asset.locationNote ? <Text style={styles.detail}>{asset.locationNote}</Text> : null}
        </View>
      ))}

      <Text style={styles.heading}>Photos</Text>
      <View style={styles.card}>
        <PhotoLine onFile={visit.evidenceCount} waiting={unsentPhotos.length} />

        {unsentPhotos.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.strip}>
            {unsentPhotos.map((photo) => (
              <Thumbnail key={photo.blobId} photo={photo} />
            ))}
          </ScrollView>
        ) : null}

        {done ? null : (
          <Button label="Take a photo" primary={visit.status === 'ON_SITE'} onPress={() => camera()} />
        )}
        <Text style={styles.detail}>
          Photos stay on this handset until they reach the office, and are deleted once
          they have. Taking them needs no signal.
        </Text>
      </View>

      <Text style={styles.heading}>Signature</Text>
      <View style={styles.card}>
        {visit.signedByName === null ? (
          <Text style={styles.detail}>
            {visit.arrivedAt === null
              ? 'Available once you are on site.'
              : 'Not signed yet.'}
          </Text>
        ) : (
          <>
            <Text style={styles.title}>{visit.signedByName}</Text>
            {visit.signedByRole ? (
              <Text style={styles.detail}>{visit.signedByRole}</Text>
            ) : null}
            <Text style={styles.detail}>
              {visit.signedAt ? `Signed ${timeWords(visit.signedAt)}` : 'Signed'}
            </Text>
            {unsentSignature === null ? null : (
              <Text style={styles.unsent}>
                {unsentSignature.uploaded ? 'Telling the office' : 'Not sent yet'}
              </Text>
            )}
            {unsentSignature?.rejection ? (
              <Text style={styles.problem}>{unsentSignature.rejection}</Text>
            ) : null}
          </>
        )}

        {done || visit.arrivedAt === null ? null : (
          <Button
            label={visit.signedByName === null ? 'Get a signature' : 'Sign again'}
            primary={visit.signedByName === null && visit.status === 'ON_SITE'}
            onPress={pad}
          />
        )}
      </View>

      {!done && visit.status === 'ON_SITE' ? (
        <View style={styles.card}>
          <Text style={styles.label}>Finish the visit</Text>
          {visit.signedByName === null ? (
            <Text style={styles.warn}>
              Nobody has signed this off. You cannot collect a signature once you have
              left site.
            </Text>
          ) : null}
          <TextInput
            style={styles.input}
            value={notes}
            onChangeText={setNotes}
            placeholder="What you found and what you did"
            placeholderTextColor={colour.inkFaint}
            multiline
          />
          {OUTCOMES.map(([outcome, label]) => (
            <Button
              key={outcome}
              label={label}
              primary={outcome === 'FIXED'}
              onPress={() => act(() => completeVisit(visit, outcome, notes))}
            />
          ))}
        </View>
      ) : null}

      {done ? (
        <View style={styles.card}>
          <Text style={styles.label}>Finished</Text>
          <Text style={styles.detail}>
            {visit.outcome ? outcomeWords(visit.outcome) : 'Closed'}
          </Text>
          {visit.outcomeNotes ? (
            <Text style={styles.detail}>{visit.outcomeNotes}</Text>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

/**
 * "3 on file, 1 waiting" — in that order, because the first number is the one an
 * engineer is checking against the job and the second is a transient.
 */
function PhotoLine({ onFile, waiting }: { onFile: number; waiting: number }) {
  if (onFile === 0 && waiting === 0) return null;
  const parts = [
    onFile > 0 ? `${onFile} ${onFile === 1 ? 'photo' : 'photos'} on file` : null,
    waiting > 0 ? `${waiting} waiting to send` : null,
  ].filter((part) => part !== null);
  return <Text style={styles.detail}>{parts.join(' · ')}</Text>;
}

function Thumbnail({ photo }: { photo: UnsentPhoto }) {
  return (
    <View style={styles.thumbnail}>
      <Image
        source={{ uri: photo.uri }}
        style={styles.thumbnailImage}
        resizeMode="cover"
        alt={photo.caption ?? 'Photograph waiting to be sent'}
      />
      <Text style={styles.thumbnailLabel} numberOfLines={1}>
        {photo.rejection !== null
          ? 'Refused'
          : photo.uploaded
            ? 'Sent, filing'
            : 'Waiting'}
      </Text>
      {photo.caption === null ? null : (
        <Text style={styles.thumbnailLabel} numberOfLines={1}>
          {photo.caption}
        </Text>
      )}
    </View>
  );
}

function Button({
  label,
  onPress,
  primary = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary ? styles.buttonPrimary : styles.buttonQuiet,
        pressed && styles.buttonPressed,
      ]}
    >
      <Text style={primary ? styles.buttonPrimaryLabel : styles.buttonQuietLabel}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * Why a task was not done, as a fixed list rather than a text box.
 *
 * Not `Alert.prompt`, which looks like the obvious answer and is a trap: its
 * implementation is wrapped in `if (Platform.OS === 'ios')` with no else, so on Android it
 * is a function that exists, accepts the call and does nothing. The button would have been
 * silently dead on half the fleet.
 *
 * Fixed reasons are the better answer regardless. They are faster to tap with a gloved
 * hand, and they give compliance reporting something it can count: "no access at this site
 * eleven times this quarter" is a conversation with the client, where eleven spellings of
 * the same sentence are not. A free-text "other" can follow once there is a screen to type
 * it on.
 */
const SKIP_REASONS: readonly string[] = [
  'No access',
  'Parts required',
  'Unsafe to proceed',
  'Needs a specialist',
  'Not enough time',
];

const OUTCOMES: readonly (readonly [HandsetVisitOutcome, string])[] = [
  ['FIXED', 'Fixed'],
  ['RETURN_REQUIRED', 'Return needed'],
  ['PARTS_ON_ORDER', 'Parts needed'],
  ['NO_ACCESS', 'No access'],
  ['NO_FAULT_FOUND', 'No fault found'],
];

const OUTCOME_WORDS: Record<HandsetVisitOutcome, string> = {
  FIXED: 'Fixed',
  RETURN_REQUIRED: 'Return needed',
  PARTS_ON_ORDER: 'Parts on order',
  NO_ACCESS: 'No access',
  QUOTE_REQUIRED: 'Quote required',
  NO_FAULT_FOUND: 'No fault found',
  REFERRED_TO_SPECIALIST: 'Referred to a specialist',
};

function outcomeWords(outcome: HandsetVisitOutcome): string {
  return OUTCOME_WORDS[outcome];
}

/**
 * What the handset recorded about where the engineer was when they arrived.
 *
 * Shown to the engineer, plainly, because this is a position taken from a person: one
 * that may later be read out in a dispute about an attendance SLA. Saying nothing would
 * make it surveillance, and saying it in the office's language — "corroborated" — would
 * make it sound like a verdict on them. The verdict belongs to whoever reads the
 * certificate; the engineer gets the fact.
 *
 * Never a reproach, either. `away` is a real and ordinary thing: a gatehouse half a mile
 * from the plant, a site whose recorded coordinates are the client's head office. The
 * wording says what the numbers say and stops there.
 */
function arrivalWords(visit: HandsetVisit): string {
  const verdict = corroborateArrival({
    fix:
      visit.arrivalLatitude === null || visit.arrivalLongitude === null
        ? null
        : { latitude: visit.arrivalLatitude, longitude: visit.arrivalLongitude },
    accuracyM: visit.arrivalAccuracyM,
    site:
      visit.site.latitude === null || visit.site.longitude === null
        ? null
        : { latitude: visit.site.latitude, longitude: visit.site.longitude },
  });

  switch (verdict.kind) {
    case 'not_recorded':
      return 'Arrived. No location recorded.';
    case 'site_not_located':
      return 'Arrived. Location recorded; this site has no coordinates to compare it to.';
    case 'at_site':
      return `Arrived at the site, ${formatMetres(verdict.distanceM)} from its recorded position.`;
    case 'uncertain':
      return `Arrived. Location was ${formatMetres(verdict.distanceM)} from the site, too rough to say more.`;
    case 'away':
      return `Arrived. Location was ${formatMetres(verdict.distanceM)} from the site.`;
  }
}

function statusWords(status: string): string {
  switch (status) {
    case 'PLANNED':
    case 'DISPATCHED':
      return 'Not started';
    case 'TRAVELLING':
      return 'On the way';
    case 'ON_SITE':
      return 'On site';
    case 'COMPLETED':
      return 'Finished';
    case 'ABORTED':
      return 'Abandoned';
    default:
      return status;
  }
}

/**
 * The time of day, in the handset's own timezone.
 *
 * Deliberately not the date: a signature an engineer is looking at was given minutes
 * ago, on site, and "14:32" is what they would say. `toLocaleTimeString` with no locale
 * follows the phone's settings, which is what an engineer has already chosen.
 */
function timeWords(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'just now';
  return at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function taskWords(task: HandsetTask): string {
  switch (task.status) {
    case 'COMPLETED':
      return 'Done';
    case 'SKIPPED':
      return 'Not done';
    case 'FAILED':
      return 'Failed';
    case 'IN_PROGRESS':
      return 'Started';
    default:
      return 'To do';
  }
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
  actions: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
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
  title: { color: colour.ink, fontSize: 18, fontWeight: weight.light },
  detail: { color: colour.inkMuted, fontSize: 14, fontWeight: weight.light },
  access: { color: colour.ink, fontSize: 14, fontWeight: weight.light },
  unsent: { color: colour.inkFaint, fontSize: 13, fontWeight: weight.light },
  warn: { color: colour.atRisk, fontSize: 13, fontWeight: weight.light },
  problem: { color: colour.breached, fontSize: 13, fontWeight: weight.light },
  input: {
    color: colour.ink,
    fontSize: 15,
    fontWeight: weight.light,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    borderRadius: radius.card,
    padding: space.sm,
    minHeight: 80,
    textAlignVertical: 'top',
  },
  button: {
    borderRadius: radius.control,
    paddingVertical: 12,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    flexGrow: 1,
  },
  buttonPrimary: { backgroundColor: colour.accent },
  buttonQuiet: {
    backgroundColor: colour.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
  },
  buttonPressed: { opacity: 0.85 },
  buttonPrimaryLabel: {
    color: colour.surfaceRaised,
    fontSize: 16,
    fontWeight: weight.medium,
  },
  strip: { marginTop: space.sm, marginHorizontal: -space.xs },
  thumbnail: { width: 92, marginHorizontal: space.xs, gap: 2 },
  thumbnailImage: {
    width: 92,
    height: 92,
    borderRadius: radius.card,
    backgroundColor: colour.surfaceSunken,
  },
  thumbnailLabel: { color: colour.inkFaint, fontSize: 11, fontWeight: weight.light },
  buttonQuietLabel: { color: colour.ink, fontSize: 16, fontWeight: weight.regular },
});
