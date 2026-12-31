// calendar: the sheet over the page. One event with its time, and a day and time to move it to; or all of one day.
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, txt } from '@/components/ui';
import { ALL_DAY, HOUR, moved, step, type CalendarEvent, type Placed } from './place';
import { Arrow, DayRows, type Look, type Picks } from './look';
import { MonthGrid } from './month';
import { dated, longDay, nameOf, t, titleOf, whenOf } from './say';

function Sheet({ title, look, close, children }: { title: string; look: Look; close: () => void; children: ReactNode }) {
  const { theme } = look;
  const inset = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        {/* A tap outside the sheet closes it. A screen reader uses the Close button instead. */}
        <Pressable accessible={false} onPress={close} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.55)' }} />
        <View style={{ width: '100%', maxWidth: 520, maxHeight: '92%', alignSelf: 'center', backgroundColor: theme.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderBottomWidth: 0, borderColor: theme.border }}>
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 20 + inset.bottom, gap: 10 }}>
            <Text accessibilityRole="header" style={[txt.head, look.text, { color: theme.text }]}>{title}</Text>
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function DaySheet<E extends CalendarEvent>({ day, events, look, close, ...ways }: { day: Date; events: Placed<E>[]; look: Look; close: () => void } & Picks<E>) {
  return (
    <Sheet title={longDay(day)} look={look} close={close}>
      <DayRows day={day} events={events} look={look} {...ways} />
      <Button plain label={t('Close')} onPress={close} />
    </Sheet>
  );
}

/** One part of the time with a step either way. */
function Turn({ shown, less, more, add, look }: { shown: string; less: string; more: string; add: (n: 1 | -1) => void; look: Look }) {
  return (
    <View style={[look.row, { flexGrow: 1, minWidth: Math.ceil(88 + 80 * look.scale), alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: look.theme.border, borderRadius: 14 }]}>
      <Arrow n={-1} label={less} onPress={() => add(-1)} look={look} />
      <Text allowFontScaling={false} numberOfLines={1} style={[txt.label, look.size(16), { flexShrink: 1, color: look.theme.text }]}>{shown}</Text>
      <Arrow n={1} label={more} onPress={() => add(1)} look={look} />
    </View>
  );
}

export function EventSheet<E extends CalendarEvent>({ e, today, first, look, move, saving, close }: { e: Placed<E>; today: Date; first?: number; look: Look; move?: (day: Date, min: number) => void; saving: boolean; close: () => void }) {
  const [day, setDay] = useState(e.a.day);
  const [page, setPage] = useState(e.a.day);
  const [min, setMin] = useState(e.a.min);
  const [W, setW] = useState(320);
  const { theme } = look;
  const to = move ? moved(e, day, min) : null;
  // The hour and the minutes turn by themselves: neither changes the day.
  const hours = (n: number) => setMin((min + n * HOUR + ALL_DAY) % ALL_DAY);
  const five = (n: number) => setMin(min - (min % HOUR) + ((n > 0 ? Math.floor((min % HOUR) / 5) * 5 + 5 : Math.ceil((min % HOUR) / 5) * 5 - 5) + HOUR) % HOUR);
  return (
    <Sheet title={titleOf(e)} look={look} close={close}>
      <Text style={[txt.body, look.text, { color: theme.muted }]}>{e.done ? `${whenOf(e)} · ${t('Done')}` : whenOf(e)}</Text>
      {!!move && (
        <View style={{ gap: 8 }} onLayout={(l) => setW(l.nativeEvent.layout.width)}>
          <Text style={[txt.label, look.text, { color: theme.text, marginTop: 6 }]}>{t('Move to')}</Text>
          <View style={[look.row, { alignItems: 'center' }]}>
            <Arrow n={-1} label={t('Previous')} onPress={() => setPage(step('month', page, -1))} look={look} />
            <Text style={[txt.small, { flex: 1, textAlign: 'center', color: theme.text }]}>{nameOf('month', page)}</Text>
            <Arrow n={1} label={t('Next')} onPress={() => setPage(step('month', page, 1))} look={look} />
          </View>
          <MonthGrid day={day} shown={page} today={today} first={first} W={W} small look={look} pick={(d) => { setDay(d); setPage(d); }} />
          {!e.allDay && (
            <View style={[look.row, { flexWrap: 'wrap', gap: 8 }]}>
              <Turn shown={dated(new Date(2026, 0, 1, 0, min), { hour: 'numeric' })} less={t('An hour earlier')} more={t('An hour later')} add={hours} look={look} />
              <Turn shown={dated(new Date(2026, 0, 1, 0, min), { hour: 'numeric', minute: '2-digit' })} less={t('5 minutes earlier')} more={t('5 minutes later')} add={five} look={look} />
            </View>
          )}
          <Text accessibilityLiveRegion="polite" style={[txt.label, look.text, { color: theme.text }]}>{whenOf(to ? to.as : e)}</Text>
          <Button label={t('Move')} loading={saving} onPress={() => { if (to) move(day, min); else close(); }} />
        </View>
      )}
      <Button plain label={t('Close')} onPress={close} />
    </Sheet>
  );
}
