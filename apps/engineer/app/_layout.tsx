import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colour, weight } from '../src/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          contentStyle: { backgroundColor: colour.surface },
          headerStyle: { backgroundColor: colour.surface },
          headerShadowVisible: false,
          headerTintColor: colour.ink,
          headerTitleStyle: { fontWeight: weight.regular, fontSize: 17 },
        }}
      >
        <Stack.Screen name="index" options={{ title: 'Today' }} />
        {/* No header: there is nothing to go back to from a sign-in screen. */}
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack>
    </SafeAreaProvider>
  );
}
