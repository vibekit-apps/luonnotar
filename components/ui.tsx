// The app's small UI kit. Plain React Native, colored by lib/theme.ts and set in
// Manrope (components/fonts/, loaded by useKitFonts in app/_layout.tsx), so a
// restyle is one edit there. Use these for every screen so the app looks like
// one app; add a new piece here when two screens need it.
//   Screen, Card, Row, Divider, Field, Button       what screens are built from
//   Hero, Badge, Empty, Skeleton                    a headline number, a pill, nothing here yet, loading
//   txt, font, balance, gradient(t), tap()          the type scale, the font names, even line breaks, the accent blend, a haptic tick
// A photo picker is components/PhotoField.tsx, apart so a screen without one never reads it.
import { requireOptionalNativeModule } from 'expo';
import { useFonts } from 'expo-font';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Easing, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaListener, SafeAreaView } from 'react-native-safe-area-context';
import { dark, light, useTheme, type Theme } from '../lib/theme';

/** One family per weight: pick a name here and never set fontWeight beside it. */
export const font = { body: 'Manrope-Medium', semi: 'Manrope-SemiBold', bold: 'Manrope-ExtraBold' };

// On the web a line that wraps splits evenly, so no word is left alone on the last line.
// Spread it into a Text style that can wrap: `[txt.body, balance, { color: t.text }]`.
export const balance = (Platform.OS === 'web' ? { textWrap: 'balance' } : {}) as object;

/** The type scale. Spread one into a Text style and add the color: `[txt.body, { color: t.text }]`. */
export const txt = {
  display: { fontFamily: font.bold, fontSize: 48, lineHeight: 54, letterSpacing: -1.6 },
  title: { fontFamily: font.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.7 },
  head: { fontFamily: font.bold, fontSize: 19, lineHeight: 26, letterSpacing: -0.3 },
  label: { fontFamily: font.semi, fontSize: 16, lineHeight: 22 },
  body: { fontFamily: font.body, fontSize: 16, lineHeight: 23 },
  small: { fontFamily: font.body, fontSize: 14, lineHeight: 20 },
  eyebrow: { fontFamily: font.bold, fontSize: 12, lineHeight: 16, letterSpacing: 1, textTransform: 'uppercase' },
} as const;

/** Loads the kit's font. app/_layout.tsx waits for it, so no screen draws in the wrong
 *  letters first. True once loaded, and also if loading failed (the phone's font shows). */
export function useKitFonts(): boolean {
  const [loaded, error] = useFonts({
    [font.body]: require('./fonts/Manrope-Medium.ttf'),
    [font.semi]: require('./fonts/Manrope-SemiBold.ttf'),
    [font.bold]: require('./fonts/Manrope-ExtraBold.ttf'),
  });
  return loaded || !!error;
}

/** The accent blend as a style, for the one or two things a screen is about. */
export const gradient = (t: Theme) => ({ backgroundColor: t.accent, backgroundImage: `linear-gradient(135deg, ${t.accent}, ${t.accent2})` });

// The phone's haptics, when the app it runs in has them (Expo Go does). No package
// to install: on the web, or in a build without them, tap() does nothing.
const haptics = requireOptionalNativeModule<any>('ExpoHaptics');

/** A small tick under the finger: 'light' for a press, 'success' or 'error' for how it went. */
export function tap(kind: 'light' | 'success' | 'error' = 'light') {
  try {
    const sent = kind === 'light' ? haptics?.impactAsync?.('light') : haptics?.notificationAsync?.(kind);
    sent?.catch?.(() => {});
  } catch {}
}

const native = Platform.OS !== 'web';
// People who turned motion off on their phone get none.
let still = false;
AccessibilityInfo.isReduceMotionEnabled().then((on) => { still = on; }).catch(() => {});

// Fades and lifts its children in once; `index` staggers the first rows of a list.
function Rise({ index = 0, children }: { index?: number; children: ReactNode }) {
  const shown = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(shown, { toValue: 1, duration: 280, delay: index < 8 ? index * 45 : 0, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [shown, index]);
  return <Animated.View style={{ opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }}>{children}</Animated.View>;
}

// A press sinks a little and springs back.
function usePress() {
  const scale = useRef(new Animated.Value(1)).current;
  const to = (toValue: number) => () => Animated.spring(scale, { toValue, speed: 40, bounciness: 0, useNativeDriver: native }).start();
  return { scale, onPressIn: to(still ? 1 : 0.97), onPressOut: to(1) };
}

// A color at part strength, for a tile behind a letter. Falls back to `raise` for a color that is not #rrggbb.
const soft = (color: string, t: Theme) => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}2e` : t.raise);
// The letter on that tile. On the light look most tints are too pale for 4.5:1 on their own soft tile,
// so the letter is drawn at three quarters of each channel.
const ink = (color: string, t: Theme) => {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m || t !== light) return color;
  return '#' + m[1].match(/../g)!.map((h) => Math.round(parseInt(h, 16) * 0.75).toString(16).padStart(2, '0')).join('');
};

// The column every screen sits in: the full width on a phone, centred and no wider than a
// phone's comfortable reading width on a tablet or a computer.
const column = { width: '100%', maxWidth: 600, alignSelf: 'center' } as const;

/** A full screen with the app's background and an optional big title (`eyebrow` is the small line over it).
 *  `scroll` for a screen of forms or cards; leave it off when the screen is a FlatList.
 *  On a phone the listener measures this page, so one that ends at the tab bar leaves no strip above it. */
export function Screen({ title, eyebrow, scroll, children }: { title?: string; eyebrow?: string; scroll?: boolean; children: ReactNode }) {
  const t = useTheme();
  const head = title ? (
    <View style={{ marginTop: 14, marginBottom: 16 }}>
      {!!eyebrow && <Text style={[txt.eyebrow, { color: t.muted, marginBottom: 2 }]}>{eyebrow}</Text>}
      <Text accessibilityRole="header" style={[txt.title, balance, { color: t.text }]}>{title}</Text>
    </View>
  ) : null;
  const page = (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      {scroll ? (
        <ScrollView contentContainerStyle={[column, { paddingHorizontal: 20, paddingBottom: 24 }]} keyboardShouldPersistTaps="handled">
          {head}
          {children}
        </ScrollView>
      ) : (
        <View style={[column, { flex: 1, paddingHorizontal: 20 }]}>
          {head}
          {children}
        </View>
      )}
    </SafeAreaView>
  );
  return Platform.OS === 'web' ? page : <SafeAreaListener onChange={() => {}}>{page}</SafeAreaListener>;
}

/** A raised box that groups related things. */
export function Card({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <View style={{ backgroundColor: t.card, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 14, marginBottom: 14, borderWidth: 1, borderColor: t.border }}>{children}</View>;
}

/** The headline card on the accent blend: a small label, one big number or word, a line under it. */
export function Hero({ eyebrow, value, note }: { eyebrow?: string; value: string | number; note?: string }) {
  const t = useTheme();
  return (
    <Rise>
      <View style={[gradient(t), { borderRadius: 26, padding: 22, marginBottom: 20, overflow: 'hidden' }]}>
        <View style={{ position: 'absolute', top: -100, right: -60, width: 220, height: 220, borderRadius: 110, backgroundColor: '#ffffff', opacity: t === dark ? 0.08 : 0.04 }} />
        {!!eyebrow && <Text style={[txt.eyebrow, { color: t.onAccent }]}>{eyebrow}</Text>}
        <Text style={[txt.display, { color: t.onAccent }]}>{value}</Text>
        {!!note && <Text style={[txt.small, balance, { fontFamily: font.semi, color: t.onAccent }]}>{note}</Text>}
      </View>
    </Rise>
  );
}

/** A small pill: a status or a tag. `tone` colors it. */
export function Badge({ label, tone }: { label: string; tone?: 'accent' | 'ok' | 'danger' }) {
  const t = useTheme();
  const color = tone ? t[tone] : t.muted;
  return (
    <View style={{ borderRadius: 999, borderWidth: 1, borderColor: tone ? color : t.border, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Text style={{ fontFamily: font.bold, fontSize: 11, lineHeight: 16, color }}>{label}</Text>
    </View>
  );
}

/** One line in a list: a label, an optional smaller line under it, and something on the right
 *  (text or an icon). `tile` leads it with a letter or emoji on a square of `tint`. Pass onPress
 *  to make the whole row tappable; `index` (a list's row number) lets the first rows rise in turn.
 *  Rows draw no line of their own: put a Divider between two (a FlatList's ItemSeparatorComponent). */
export function Row({ label, detail, right, onPress, tile, tint, index }: { label: string; detail?: string; right?: ReactNode; onPress?: () => void; tile?: string; tint?: string; index?: number }) {
  const t = useTheme();
  const color = tint || t.accent;
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
      {!!tile && (
        <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: soft(color, t), alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: font.bold, fontSize: 17, color: ink(color, t) }}>{tile.toUpperCase()}</Text>
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={[txt.label, { color: t.text }]}>{label}</Text>
        {!!detail && <Text style={[txt.small, balance, { color: t.muted, marginTop: 1 }]}>{detail}</Text>}
      </View>
      {typeof right === 'string' ? <Text style={[txt.small, { color: t.muted }]}>{right}</Text> : right}
    </View>
  );
  return (
    <Rise index={index}>
      {onPress ? <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>{body}</Pressable> : body}
    </Rise>
  );
}

/** The thin line between two Rows. `tiles` when the rows lead with a tile: the line then starts
 *  under the text, not under the tile. */
export function Divider({ tiles }: { tiles?: boolean }) {
  const t = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.border, marginStart: tiles ? 58 : 0 }} />;
}

/** A labeled text box. Takes every TextInput prop (secureTextEntry, keyboardType, ...). */
export function Field({ label, ...input }: { label: string } & TextInputProps) {
  const t = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={[txt.small, { fontFamily: font.semi, color: t.muted, marginBottom: 6 }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={t.muted}
        {...input}
        onFocus={(e) => { setFocused(true); input.onFocus?.(e); }}
        onBlur={(e) => { setFocused(false); input.onBlur?.(e); }}
        style={[{ backgroundColor: t.card, color: t.text, borderRadius: 16, borderWidth: 1, borderColor: focused ? t.accent : t.border, paddingHorizontal: 16, paddingVertical: 14, fontFamily: font.body, fontSize: 16 }, focused && Platform.OS === 'web' && { outlineStyle: 'solid', outlineWidth: 2, outlineColor: t.accent, outlineOffset: 2 }, input.style]}
      />
    </View>
  );
}

/** The one tappable thing. `plain` is a quiet text button (Cancel, Sign out); `loading` shows a spinner and ignores taps. */
export function Button({ label, onPress, plain, loading }: { label: string; onPress: () => void; plain?: boolean; loading?: boolean }) {
  const t = useTheme();
  const { scale, ...press } = usePress();
  return (
    <Pressable
      onPress={loading ? undefined : () => { tap(); onPress(); }}
      {...press}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!loading }}
    >
      <Animated.View style={[{ borderRadius: 16, paddingVertical: 15, paddingHorizontal: 18, alignItems: 'center', marginTop: 4, marginBottom: 8, transform: [{ scale }] }, !plain && gradient(t)]}>
        {loading ? <ActivityIndicator color={plain ? t.accent : t.onAccent} /> : <Text style={{ fontFamily: font.bold, fontSize: 16, lineHeight: 22, color: plain ? t.accent : t.onAccent }}>{label}</Text>}
      </Animated.View>
    </Pressable>
  );
}

/** Nothing here yet, or it did not load: a title, a line, and one way forward (`action` + `onAction`). */
export function Empty({ title, text, action, onAction }: { title: string; text?: string; action?: string; onAction?: () => void }) {
  const t = useTheme();
  return (
    <Rise>
      <View style={{ backgroundColor: t.card, borderRadius: 20, borderWidth: 1, borderColor: t.border, paddingHorizontal: 20, paddingVertical: 28, marginBottom: 14, alignItems: 'center' }}>
        <View style={[gradient(t), { width: 52, height: 52, borderRadius: 17, marginBottom: 16 }]} />
        <Text style={[txt.head, balance, { color: t.text, textAlign: 'center' }]}>{title}</Text>
        {!!text && <Text style={[txt.small, { color: t.muted, textAlign: 'center', marginTop: 4 }]}>{text}</Text>}
        {!!action && !!onAction && <View style={{ alignSelf: 'stretch', marginTop: 14 }}><Button label={action} onPress={onAction} /></View>}
      </View>
    </Rise>
  );
}

/** Grey blocks that breathe where `rows` rows are about to be. Show it while a list loads. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  const t = useTheme();
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 0.45, duration: 700, useNativeDriver: native }),
      Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: native }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <Animated.View style={{ opacity: pulse }} accessibilityLabel="Loading">
      {Array.from({ length: rows }, (_, i) => <View key={i} style={{ height: 60, borderRadius: 16, backgroundColor: t.card, marginBottom: 8 }} />)}
    </Animated.View>
  );
}
