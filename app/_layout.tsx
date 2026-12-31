// The app's frame. Every file in app/ is a screen (Expo Router): the tabs are
// in app/(tabs)/ (the first one, index.tsx, is what opens), app/login.tsx is
// /login, and app/detail.tsx would be /detail.
//
// It also covers every screen with the waking state while the app's server
// wakes up (components/WakingScreen.tsx; lib/api.ts decides when), so no
// screen has to handle it. Screens draw once the kit's font is in
// (useKitFonts, components/ui.tsx).
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { View } from 'react-native';
import { useKitFonts } from '@/components/ui';
import { WakingScreen } from '@/components/WakingScreen';
import { useWakingState } from '@/lib/api';
import { LOOK, dark, useTheme } from '@/lib/theme';

export default function RootLayout() {
  const waking = useWakingState();
  const ready = useKitFonts();
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <StatusBar style={(waking && LOOK !== 'light') || t === dark ? 'light' : 'dark'} />
      {ready && <Stack screenOptions={{ headerShown: false, title: 'Luonnotar', contentStyle: { backgroundColor: t.bg } }} />}
      {waking && <WakingScreen state={waking} />}
    </View>
  );
}
