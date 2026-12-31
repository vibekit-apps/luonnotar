// calendar, the look: sizes, the parts each view is made of, and the swipe from one page to the next.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState, type ReactNode } from 'react';
import { PanResponder, PixelRatio, Pressable, Text, View } from 'react-native';
import { font, txt } from '@/components/ui';
import { useTheme } from '@/lib/theme';
import { flow } from '@/native-features/words';
import { clamp } from '../charts/points';
import { onDay, type CalendarEvent, type Placed } from './place';
import { plain, spoken, t, titleOf, whenOn } from './say';

export function useLook() {
  const theme = useTheme();
  const { rtl, row, text } = flow();
  // Large text grows the calendar with it, up to what seven days beside each other can hold.
  const scale = clamp(PixelRatio.getFontScale(), 0.85, 1.35);
  return {
    theme, rtl, row, text, scale,
    size: (n: number) => ({ fontSize: n * scale, lineHeight: Math.ceil(n * scale * 1.35) }),
    // For a box whose places are counted in pixels: it always runs from the left (direction: 'ltr') and is turned here.
    across: { flexDirection: rtl ? 'row-reverse' : 'row' } as const,
    side: { textAlign: rtl ? 'right' : 'left', writingDirection: rtl ? 'rtl' : 'ltr' } as const,
  };
}
export type Look = ReturnType<typeof useLook>;
export const colorOf = (e: Placed, look: Look) => e.raw.color || look.theme.accent;

/** Turns a page when a finger goes sideways; up and down still scrolls. */
export function useSwipe(turn: (n: 1 | -1) => void) {
  const now = useRef(turn);
  now.current = turn;
  const [pan] = useState(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.numberActiveTouches < 2 && Math.abs(g.dx) > 16 && Math.abs(g.dx) > 2 * Math.abs(g.dy),
    onPanResponderRelease: (_e, g) => { if (Math.abs(g.dx) > 48) now.current((g.dx < 0) === flow().rtl ? -1 : 1); },
  }));
  return pan.panHandlers;
}

export function Tap({ label, onPress, look, on, name, role = 'button', edge = true }: { label: string; onPress: () => void; look: Look; on?: boolean; name?: string; role?: 'button' | 'tab'; edge?: boolean }) {
  const { theme } = look;
  return (
    <Pressable onPress={onPress} accessibilityRole={role} accessibilityLabel={name || label} aria-selected={role === 'tab' ? !!on : undefined}
      style={({ pressed }) => ({ minHeight: 44, minWidth: 44, flexShrink: role === 'tab' ? 1 : 0, flexGrow: role === 'tab' ? 1 : 0, paddingHorizontal: role === 'tab' ? 6 : 12, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: edge ? 1 : 0, borderColor: on ? theme.text : theme.border, backgroundColor: on ? theme.text : 'transparent', opacity: pressed ? 0.6 : 1 })}>
      <Text allowFontScaling={false} numberOfLines={1} style={[txt.small, look.size(14), { fontFamily: font.semi, color: on ? theme.bg : theme.text }]}>{label}</Text>
    </Pressable>
  );
}
export function Arrow({ n, label, onPress, look }: { n: 1 | -1; label: string; onPress: () => void; look: Look }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}>
      <Ionicons name={n < 0 !== look.rtl ? 'chevron-back' : 'chevron-forward'} size={22} color={look.theme.text} />
    </Pressable>
  );
}

/** A day's number: today filled with the app's color, the picked one with the text's. */
export function DayMark({ day, now, picked, out, look }: { day: Date; now: boolean; picked: boolean; out?: boolean; look: Look }) {
  const { theme } = look;
  const size = Math.round(30 * look.scale);
  const fill = now ? theme.accent : picked ? theme.text : 'transparent';
  return (
    <View style={{ borderRadius: size, borderWidth: 2, padding: 1, borderColor: now && picked ? theme.accent : 'transparent' }}>
      <View style={{ height: size, minWidth: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: fill }}>
        <Text allowFontScaling={false} style={[txt.small, look.size(14), { fontFamily: now || picked ? font.bold : font.semi, color: now ? theme.onAccent : picked ? theme.bg : out ? theme.muted : theme.text }]}>{plain(day.getDate())}</Text>
      </View>
    </View>
  );
}
/** Up to three dots under a day: something is on it. */
export function Dots({ events, look }: { events: Placed[]; look: Look }) {
  return (
    <View style={[look.across, { gap: 3, height: 6 }]}>
      {events.slice(0, 3).map((e) => <View key={e.key} style={{ height: 6, aspectRatio: 1, borderRadius: 3, backgroundColor: colorOf(e, look) }} />)}
    </View>
  );
}

/** What an event is drawn on: a tint of its color under the app's own text, so any color can be read. `cut`: it began before what is shown. */
export function Tint({ e, cut, look, children }: { e: Placed; cut?: boolean; look: Look; children: ReactNode }) {
  const color = colorOf(e, look);
  const corner = cut ? 0 : 5;
  return (
    <View style={[look.rtl ? { borderTopLeftRadius: 5, borderBottomLeftRadius: 5, borderTopRightRadius: corner, borderBottomRightRadius: corner } : { borderTopRightRadius: 5, borderBottomRightRadius: 5, borderTopLeftRadius: corner, borderBottomLeftRadius: corner }, { flex: 1, overflow: 'hidden', backgroundColor: look.theme.card }]}>
      <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: color, opacity: 0.2 }} />
      {!cut && <View style={[look.rtl ? { right: 0 } : { left: 0 }, { position: 'absolute', top: 0, bottom: 0, borderLeftWidth: 3, borderColor: color }]} />}
      {children}
    </View>
  );
}
/** An event's title, struck through with a tick when it is done. */
export function Title({ e, look, size = 12, lines = 1 }: { e: Placed; look: Look; size?: number; lines?: number }) {
  return <Text allowFontScaling={false} numberOfLines={lines} style={[txt.small, look.size(size), look.side, { fontFamily: font.semi, color: look.theme.text, textDecorationLine: e.done ? 'line-through' : 'none' }]}>{e.done ? `✓ ${titleOf(e)}` : titleOf(e)}</Text>;
}

export type Picks<E extends CalendarEvent> = { pick: (e: Placed<E>) => void; hold?: (e: Placed<E>) => void };
/** The ways into an event: a tap opens it; holding it, or the same action of a screen reader, moves it. */
export const waysIn = <E extends CalendarEvent>(e: Placed<E>, { pick, hold }: Picks<E>, said?: boolean) => ({
  accessibilityRole: 'button' as const,
  accessibilityLabel: spoken(e, said),
  onPress: () => pick(e),
  ...(hold && {
    onLongPress: () => hold(e),
    accessibilityActions: [{ name: 'activate' }, { name: 'move', label: t('Move') }],
    onAccessibilityAction: (a: { nativeEvent: { actionName: string } }) => (a.nativeEvent.actionName === 'move' ? hold(e) : pick(e)),
  }),
});

/** An event as a row a finger can take, with its Move beside it. `when`: how its time is said here. */
export function EventRow<E extends CalendarEvent>({ e, when, look, pick, hold }: { e: Placed<E>; when: string; look: Look } & Picks<E>) {
  const { theme } = look;
  return (
    <View style={[look.row, { alignItems: 'center', gap: 4, borderTopWidth: 1, borderColor: theme.border }]}>
      <Pressable {...waysIn(e, { pick, hold }, true)} style={({ pressed }) => [look.row, { flex: 1, minHeight: 52, paddingVertical: 8, gap: 10, alignItems: 'center', opacity: pressed ? 0.6 : 1 }]}>
        <View style={{ alignSelf: 'stretch', borderLeftWidth: 4, borderRadius: 2, borderColor: colorOf(e, look) }} />
        <View style={{ flex: 1, gap: 1 }}>
          <Text style={[txt.label, look.text, { color: theme.text, textDecorationLine: e.done ? 'line-through' : 'none' }]}>{titleOf(e)}</Text>
          <Text style={[txt.small, look.text, { color: theme.muted }]}>{when}</Text>
        </View>
        {e.done && <Ionicons name="checkmark-circle" size={20} color={theme.ok} />}
      </Pressable>
      {!!hold && <Tap label={t('Move')} name={t('Move: {title}', { title: titleOf(e) })} edge={false} look={look} onPress={() => hold(e)} />}
    </View>
  );
}
/** One day's events under each other, or that there are none. */
export function DayRows<E extends CalendarEvent>({ day, events, look, ...ways }: { day: Date; events: Placed<E>[]; look: Look } & Picks<E>) {
  const list = onDay(events, day);
  if (!list.length) return <Text style={[txt.body, look.text, { color: look.theme.muted, paddingVertical: 12 }]}>{t('Nothing on this day')}</Text>;
  return <View>{list.map((e) => <EventRow key={e.key} e={e} when={whenOn(e, day)} look={look} {...ways} />)}</View>;
}
