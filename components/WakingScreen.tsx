// Covers the whole app while its server wakes up (app/_layout.tsx shows it,
// lib/api.ts decides when). The words are the platform's own, the same ones
// its web waking page shows, so this component only lays them out. PLATFORM
// CONTRACT: keep it; restyle it to match the app if you like. It is dark on every
// phone; an app whose LOOK is 'light' (lib/theme.ts) wakes up in its own colors.
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, Easing, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { WakingState } from '../lib/api';
import { LOOK, light as t } from '../lib/theme';

// The bar fills quickly at first, then slows, and never quite finishes on its
// own: a cold start takes around 40 s and the screen leaves the moment the
// server answers, so an honest bar approaches the end instead of claiming it.
const FILL_MS = 45_000;

const DARK = { bg: '#0b0b0d', title: '#f6f5f2', message: '#9d9ca6', track: '#1f1f24', accent: '#ff7a59', card: '#151518', border: '#29292f', cardText: '#dddcd8', onAccent: '#190d08' };

export function WakingScreen({ state }: { state: NonNullable<WakingState> }) {
  const c = LOOK !== 'light' ? DARK : { bg: t.bg, title: t.text, message: t.muted, track: t.border, accent: t.accent, card: t.card, border: t.border, cardText: t.text, onAccent: t.onAccent };
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.timing(progress, { toValue: 0.92, duration: FILL_MS, easing: Easing.out(Easing.exp), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [progress]);
  const width = progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] });

  return (
    <View style={[styles.screen, { backgroundColor: c.bg }]} accessibilityLiveRegion="polite">
      <ActivityIndicator size="large" color={c.accent} />
      <Text style={[styles.title, { color: c.title }]}>Waking up</Text>
      <Text style={[styles.message, { color: c.message }]}>{state.message}</Text>
      <View style={[styles.track, { backgroundColor: c.track }]}>
        <Animated.View style={[styles.fill, { width, backgroundColor: c.accent }]} />
      </View>
      {state.upsell && (
        <View style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]}>
          <Text style={[styles.cardText, { color: c.cardText }]}>{state.upsell.text}</Text>
          <Pressable style={[styles.cta, { backgroundColor: c.accent }]} onPress={() => Linking.openURL(state.upsell!.url)} accessibilityRole="link">
            <Text style={[styles.ctaText, { color: c.onAccent }]}>{state.upsell.label}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, zIndex: 100 },
  title: { fontSize: 26, fontWeight: '700', marginTop: 24 },
  message: { fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 8, maxWidth: 320 },
  track: { width: '70%', maxWidth: 260, height: 4, borderRadius: 2, marginTop: 28, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
  card: { marginTop: 40, alignSelf: 'stretch', maxWidth: 360, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 18, alignItems: 'center' },
  cardText: { fontSize: 15, lineHeight: 21, textAlign: 'center' },
  cta: { marginTop: 14, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 20 },
  ctaText: { fontSize: 15, fontWeight: '600' },
});
