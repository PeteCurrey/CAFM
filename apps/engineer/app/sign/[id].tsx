import { useCallback, useMemo, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  ActivityIndicator,
  LayoutChangeEvent,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  hasSubstantialInk,
  signaturePng,
  type SignatureStroke,
} from '@cafm/domain/signature';
import { attachSignature, discardFile, keepSignature } from '../../src/work/evidence';
import { readVisit } from '../../src/work/visit';
import { colour, radius, space, weight } from '../../src/theme';

/**
 * Getting the client's signature.
 *
 * The pad is the last thing that happens on site and usually the most hurried, so the
 * screen is built around two failure modes rather than around the drawing.
 *
 * The first is a signature that is not one: a thumb on the glass, a tap while the phone
 * changes hands. `hasSubstantialInk` is the floor, and "Save" stays off until it is
 * cleared — refusing afterwards would mean handing the phone back and asking again.
 *
 * The second is a signature that cannot be attributed. A mark with no name beside it
 * proves nothing months later when a client asks who agreed to the charge, so the name
 * is required and the role is offered.
 *
 * Nothing here reads the clock except through what it queues, and nothing is written
 * until Save: an abandoned pad leaves no file behind.
 */

/** The pad's logical coordinate space. The raster is this, times the scale below. */
const PAD = { width: 320, height: 180 };
/** Pixels per logical unit in the stored image: legible on a certificate at A4. */
const SCALE = 3;
const LINE_WIDTH = 1.8;

type Point = { x: number; y: number };

export default function Sign() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string; jobReference?: string }>();

  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const [live, setLive] = useState<string>('');

  /**
   * The pad's mutable drawing state, created once and never re-created.
   *
   * A finger generates touch events far faster than React will render, and routing
   * every one of them through `setState` makes the ink lag behind the fingertip —
   * which people correct for by signing more slowly and worse. So the stroke in
   * progress accumulates in this closure and is committed to state on lift; only the
   * `d` string of the live stroke goes through a render.
   *
   * The on-screen size lives here too, because a touch arrives in screen pixels and the
   * strokes have to be stored in the pad's own coordinates — otherwise the image would
   * come out at whatever size the phone happens to be.
   */
  const [pad] = useState(() => {
    const size = { width: PAD.width, height: PAD.height };
    let points: Point[] = [];

    const toPad = (x: number, y: number): Point => ({
      x: (x / size.width) * PAD.width,
      y: (y / size.height) * PAD.height,
    });

    return {
      measure: (event: LayoutChangeEvent) => {
        const { width, height } = event.nativeEvent.layout;
        if (width > 0 && height > 0) {
          size.width = width;
          size.height = height;
        }
      },
      reset: () => {
        points = [];
      },
      responder: PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // A parent that wanted this gesture would steal the downstroke of every
        // signature, which is the stroke people notice missing.
        onPanResponderTerminationRequest: () => false,

        onPanResponderGrant: (event) => {
          const { locationX, locationY } = event.nativeEvent;
          points = [toPad(locationX, locationY)];
          setLive(pathOf(points));
        },
        onPanResponderMove: (event) => {
          const { locationX, locationY } = event.nativeEvent;
          points = [...points, toPad(locationX, locationY)];
          setLive(pathOf(points));
        },
        onPanResponderRelease: () => {
          const finished = points;
          points = [];
          setLive('');
          if (finished.length > 0) setStrokes((all) => [...all, finished]);
        },
      }),
    };
  });

  const enough = useMemo(() => hasSubstantialInk(strokes as SignatureStroke[]), [strokes]);
  const named = name.trim().length > 0;

  const clear = useCallback(() => {
    pad.reset();
    setLive('');
    setStrokes([]);
    setProblem(null);
  }, [pad]);

  const save = useCallback(async () => {
    if (busy || !enough || !named) return;
    setBusy(true);
    setProblem(null);

    let kept: ReturnType<typeof keepSignature> | null = null;
    try {
      const view = await readVisit(params.id);
      if (view === null) throw new Error('That visit is no longer on this handset');

      kept = keepSignature(
        signaturePng(strokes as SignatureStroke[], {
          width: PAD.width,
          height: PAD.height,
          scale: SCALE,
          lineWidth: LINE_WIDTH,
        }),
      );

      await attachSignature({
        visit: view.visit,
        signature: kept,
        signedByName: name,
        signedByRole: role,
      });
      router.back();
    } catch (error) {
      // The file is on disk and nothing refers to it, so take it back out rather than
      // leaving the pruner to find it in an hour.
      if (kept !== null) discardFile(kept);
      setProblem(error instanceof Error ? error.message : 'Could not save the signature');
      setBusy(false);
    }
  }, [busy, enough, name, named, params.id, role, router, strokes]);

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Text style={styles.headline}>Signature</Text>
        <Text style={styles.detail}>
          {params.jobReference
            ? `Sign off for ${params.jobReference}.`
            : 'Please sign to confirm the work carried out.'}
        </Text>
      </View>

      <View style={styles.padFrame}>
        <View
          style={styles.pad}
          onLayout={pad.measure}
          accessibilityLabel="Signature pad"
          {...pad.responder.panHandlers}
        >
          <Svg style={StyleSheet.absoluteFill} viewBox={`0 0 ${PAD.width} ${PAD.height}`}>
            {strokes.map((stroke, index) => (
              <Path
                // Strokes are only ever appended or cleared wholesale, so the index is
                // stable for the life of the list.
                key={index}
                d={pathOf(stroke)}
                stroke={colour.ink}
                strokeWidth={LINE_WIDTH}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            ))}
            {live === '' ? null : (
              <Path
                d={live}
                stroke={colour.ink}
                strokeWidth={LINE_WIDTH}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            )}
          </Svg>
        </View>
        <View style={styles.rule} />
        <Text style={styles.padHint}>
          {enough ? 'Looks good.' : 'Sign above with a finger or a stylus.'}
        </Text>
      </View>

      <TextInput
        style={styles.input}
        value={name}
        onChangeText={setName}
        placeholder="Name of whoever signed"
        placeholderTextColor={colour.inkFaint}
        autoCapitalize="words"
        maxLength={200}
      />
      <TextInput
        style={styles.input}
        value={role}
        onChangeText={setRole}
        placeholder="Their position (optional)"
        placeholderTextColor={colour.inkFaint}
        autoCapitalize="words"
        maxLength={200}
      />

      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}

      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={clear}
          disabled={busy || strokes.length === 0}
          style={({ pressed }) => [
            styles.quiet,
            styles.grow,
            (busy || strokes.length === 0) && styles.off,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.quietLabel}>Clear</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => void save()}
          disabled={busy || !enough || !named}
          style={({ pressed }) => [
            styles.primary,
            styles.grow,
            (busy || !enough || !named) && styles.off,
            pressed && styles.pressed,
          ]}
        >
          {busy ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.primaryLabel}>Save signature</Text>
          )}
        </Pressable>
      </View>

      <Pressable
        accessibilityRole="button"
        onPress={() => router.back()}
        disabled={busy}
        style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
      >
        <Text style={styles.quietLabel}>Back to the visit</Text>
      </Pressable>
    </View>
  );
}

/** An SVG path through the points. Straight segments, like the raster the server gets. */
function pathOf(points: readonly Point[]): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  if (first === undefined) return '';
  // A single touch draws a zero-length line, which with a round cap is the dot the
  // rasteriser also draws. Without it, dotting an "i" does nothing on screen.
  if (rest.length === 0) return `M${first.x} ${first.y}L${first.x} ${first.y}`;
  return `M${first.x} ${first.y}` + rest.map((p) => `L${p.x} ${p.y}`).join('');
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.surface, padding: space.md, gap: space.md },
  header: { gap: space.xs },
  headline: { color: colour.ink, fontSize: 24, fontWeight: weight.light },
  detail: { color: colour.inkMuted, fontSize: 14, fontWeight: weight.light },
  padFrame: {
    backgroundColor: colour.surfaceRaised,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    padding: space.md,
    gap: space.sm,
  },
  pad: { height: 200, backgroundColor: colour.surfaceRaised },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colour.line },
  padHint: { color: colour.inkFaint, fontSize: 12, fontWeight: weight.light },
  input: {
    color: colour.ink,
    fontSize: 15,
    fontWeight: weight.light,
    backgroundColor: colour.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    borderRadius: radius.card,
    paddingHorizontal: space.md,
    paddingVertical: 14,
  },
  problem: { color: colour.breached, fontSize: 14, fontWeight: weight.light },
  row: { flexDirection: 'row', gap: space.sm },
  grow: { flex: 1 },
  primary: {
    backgroundColor: colour.accent,
    borderRadius: radius.control,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  primaryLabel: { color: '#ffffff', fontSize: 16, fontWeight: weight.regular },
  quiet: {
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  quietLabel: { color: colour.inkMuted, fontSize: 15, fontWeight: weight.regular },
  cancel: { alignItems: 'center', paddingVertical: space.sm },
  off: { opacity: 0.4 },
  pressed: { opacity: 0.85 },
});
