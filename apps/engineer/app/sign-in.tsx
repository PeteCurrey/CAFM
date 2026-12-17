import { useCallback, useState } from 'react';
import { useRouter } from 'expo-router';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { signIn } from '../src/auth/identity';
import { colour, radius, space, weight } from '../src/theme';

/**
 * Sign in, once, with signal.
 *
 * The only screen in this app that needs a network. Everything after it is designed to
 * work without one, which is why the session a sign-in mints lasts ninety days: an
 * engineer who has to re-authenticate in a plant room cannot work, and a handset that
 * demanded it weekly would be a handset that fails on the week it matters.
 */
export default function SignIn() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);

    const outcome = await signIn(email.trim(), password);

    if (outcome.ok) {
      // Replace, not push: there is nothing useful behind a completed sign-in, and a back
      // gesture that returns to it with the password still in the field is a password
      // left on screen in a van.
      setPassword('');
      router.replace('/');
    } else {
      setProblem(outcome.message);
    }

    setBusy(false);
  }, [busy, email, password, router]);

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View>
          <Text style={styles.label}>EntireCAFM</Text>
          <Text style={styles.headline}>Sign in</Text>
          <Text style={styles.detail}>
            You stay signed in on this handset. Do this once, somewhere with signal.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.fieldLabel}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@company.co.uk"
            placeholderTextColor={colour.inkFaint}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            keyboardType="email-address"
            inputMode="email"
            returnKeyType="next"
          />

          <Text style={[styles.fieldLabel, styles.spaced]}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="Your password"
            placeholderTextColor={colour.inkFaint}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="current-password"
            secureTextEntry
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
        </View>

        {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}

        <Pressable
          accessibilityRole="button"
          disabled={busy || email.trim().length === 0 || password.length === 0}
          onPress={() => void submit()}
          style={({ pressed }) => [
            styles.button,
            (busy || email.trim().length === 0 || password.length === 0) && styles.buttonOff,
            pressed && styles.buttonPressed,
          ]}
        >
          {busy ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.buttonLabel}>Sign in</Text>
          )}
        </Pressable>

        <Text style={styles.footnote}>
          Lost your password? The office can set a new one. There is no reset by email yet.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colour.surface },
  content: { padding: space.md, gap: space.md, justifyContent: 'center', flexGrow: 1 },
  label: {
    color: colour.inkMuted,
    fontSize: 11,
    fontWeight: weight.regular,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  headline: {
    color: colour.ink,
    fontSize: 30,
    fontWeight: weight.light,
    marginTop: space.xs,
  },
  detail: {
    color: colour.inkMuted,
    fontSize: 14,
    fontWeight: weight.light,
    marginTop: space.sm,
  },
  card: {
    backgroundColor: colour.surfaceRaised,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    padding: space.md,
  },
  fieldLabel: {
    color: colour.inkMuted,
    fontSize: 11,
    fontWeight: weight.regular,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: space.sm,
  },
  spaced: { marginTop: space.md },
  input: {
    color: colour.ink,
    fontSize: 16,
    fontWeight: weight.light,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colour.line,
    borderRadius: radius.card,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm + 2,
  },
  problem: { color: colour.breached, fontSize: 14, fontWeight: weight.light },
  button: {
    backgroundColor: colour.accent,
    borderRadius: radius.control,
    paddingVertical: space.sm + 4,
    alignItems: 'center',
  },
  buttonOff: { opacity: 0.4 },
  buttonPressed: { opacity: 0.85 },
  buttonLabel: { color: '#ffffff', fontSize: 16, fontWeight: weight.regular },
  footnote: { color: colour.inkFaint, fontSize: 12, fontWeight: weight.light },
});
