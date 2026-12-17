import { useCallback, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { attachPhoto, discardPhoto, keepPhoto, type KeptPhoto } from '../src/work/evidence';
import { readVisit } from '../src/work/visit';
import { colour, radius, space, weight } from '../src/theme';

/**
 * Taking a photograph, and deciding to keep it.
 *
 * Two states on one screen: the viewfinder, and the shot under review. The review step is
 * not politeness — a photograph of a thumb, of a reflection, or of the inside of a van is
 * worthless as evidence and an engineer who cannot see what they took will not know they
 * took it until a certificate is queried months later.
 *
 * Nothing reaches the queue until "Use photo". A rejected shot is deleted here.
 */
export default function Camera() {
  const router = useRouter();
  const params = useLocalSearchParams<{ visitId: string; taskId?: string; taskTitle?: string }>();
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);

  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shot, setShot] = useState<KeptPhoto | null>(null);
  const [caption, setCaption] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const take = useCallback(async () => {
    if (!ready || busy || camera.current === null) return;
    setBusy(true);
    setProblem(null);
    try {
      const picture = await camera.current.takePictureAsync({
        // Not 1. A 12-megapixel original is several megabytes, and these go up over a
        // mobile connection from a plant room; 0.6 is indistinguishable on a report and
        // roughly a third of the bytes. The engineer's data allowance is a real cost.
        quality: 0.6,
        // Would double the memory for the same image and nothing here reads it.
        base64: false,
        exif: false,
      });
      if (picture === undefined) throw new Error('The camera returned nothing');
      setShot(keepPhoto(picture.uri, picture.format));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not take the photo');
    }
    setBusy(false);
  }, [busy, ready]);

  const retake = useCallback(() => {
    if (shot !== null) discardPhoto(shot);
    setShot(null);
    setCaption('');
  }, [shot]);

  const use = useCallback(async () => {
    if (shot === null || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const view = await readVisit(params.visitId);
      if (view === null) throw new Error('That visit is no longer on this handset');
      await attachPhoto({
        visit: view.visit,
        photo: shot,
        taskId: params.taskId ?? null,
        caption: caption.trim(),
      });
      router.back();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not save the photo');
      setBusy(false);
    }
  }, [busy, caption, params.taskId, params.visitId, router, shot]);

  if (permission === null) {
    return (
      <View style={styles.centre}>
        <ActivityIndicator color={colour.inkFaint} />
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={styles.centre}>
        <Text style={styles.headline}>Camera access</Text>
        <Text style={styles.detail}>
          Photographs are the evidence behind a certificate. Without the camera this
          handset can record that work was done but not show it.
        </Text>
        {permission.canAskAgain ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void requestPermission()}
            style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
          >
            <Text style={styles.primaryLabel}>Allow the camera</Text>
          </Pressable>
        ) : (
          <Text style={styles.detail}>
            Turn it on for EntireFM Engineer in your phone&rsquo;s settings, then come back.
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.quiet, pressed && styles.pressed]}
        >
          <Text style={styles.quietLabel}>Back to the visit</Text>
        </Pressable>
      </View>
    );
  }

  if (shot !== null) {
    return (
      <View style={styles.screen}>
        {/* `alt` is a real React Native prop here, not a web leftover: it becomes the
            accessibility label, which is the only description a screen reader gets. */}
        <Image
          source={{ uri: shot.uri }}
          style={styles.preview}
          resizeMode="contain"
          alt="The photograph you have just taken"
        />
        <View style={styles.panel}>
          {params.taskTitle ? (
            <Text style={styles.label} numberOfLines={1}>
              {params.taskTitle}
            </Text>
          ) : null}
          <TextInput
            style={styles.input}
            value={caption}
            onChangeText={setCaption}
            placeholder="What this shows (optional)"
            placeholderTextColor={colour.inkFaint}
            maxLength={200}
          />
          {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              onPress={retake}
              disabled={busy}
              style={({ pressed }) => [styles.quiet, styles.grow, pressed && styles.pressed]}
            >
              <Text style={styles.quietLabel}>Retake</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void use()}
              disabled={busy}
              style={({ pressed }) => [styles.primary, styles.grow, pressed && styles.pressed]}
            >
              {busy ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.primaryLabel}>Use photo</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <CameraView
        ref={camera}
        style={styles.viewfinder}
        facing="back"
        onCameraReady={() => setReady(true)}
      />
      <View style={styles.panel}>
        {params.taskTitle ? (
          <Text style={styles.label} numberOfLines={1}>
            {params.taskTitle}
          </Text>
        ) : null}
        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.back()}
            style={({ pressed }) => [styles.quiet, styles.grow, pressed && styles.pressed]}
          >
            <Text style={styles.quietLabel}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Take a photo"
            onPress={() => void take()}
            disabled={!ready || busy}
            style={({ pressed }) => [
              styles.primary,
              styles.grow,
              (!ready || busy) && styles.off,
              pressed && styles.pressed,
            ]}
          >
            {busy ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.primaryLabel}>{ready ? 'Take photo' : 'Starting…'}</Text>
            )}
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.ink },
  centre: {
    flex: 1,
    backgroundColor: colour.surface,
    justifyContent: 'center',
    padding: space.md,
    gap: space.md,
  },
  viewfinder: { flex: 1 },
  preview: { flex: 1, backgroundColor: colour.ink },
  panel: { backgroundColor: colour.surface, padding: space.md, gap: space.sm },
  label: {
    color: colour.inkMuted,
    fontSize: 11,
    fontWeight: weight.regular,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  headline: { color: colour.ink, fontSize: 24, fontWeight: weight.light },
  detail: { color: colour.inkMuted, fontSize: 14, fontWeight: weight.light },
  problem: { color: colour.breached, fontSize: 14, fontWeight: weight.light },
  input: {
    color: colour.ink,
    fontSize: 15,
    fontWeight: weight.light,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    borderRadius: radius.card,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
  },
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
  off: { opacity: 0.4 },
  pressed: { opacity: 0.85 },
});
