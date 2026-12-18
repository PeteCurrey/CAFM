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
        {/*
          A modal, and without a header. The viewfinder wants the whole screen, and the
          screen carries its own Cancel — a navigation bar over a camera is chrome in the
          way of the one thing the engineer is trying to look at.
        */}
        <Stack.Screen
          name="camera"
          options={{ headerShown: false, presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        {/*
          Also a modal, for a different reason: the pad is handed to someone who does not
          work here. A back arrow to the engineer's day is the wrong thing to put in
          front of a client, and `gestureEnabled: false` keeps a stray swipe from
          dismissing the pad mid-signature.
        */}
        <Stack.Screen
          name="sign/[id]"
          options={{
            headerShown: false,
            presentation: 'modal',
            animation: 'slide_from_bottom',
            gestureEnabled: false,
          }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}
