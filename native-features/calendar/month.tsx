// calendar: a month. Dots on a phone, titles where a day has room for them; without `events` it only picks a day.
import { Pressable, Text, View } from 'react-native';
import { font, txt } from '@/components/ui';
import { lanes, LANES, onDay, weeksOf, type Bar, type CalendarEvent, type Placed } from './place';
import { DayMark, Dots, Tint, Title, type Look } from './look';
import { dated, plain, spokenDay, longDay, t, timeOf } from './say';

type Props<E extends CalendarEvent> = { day: Date; shown?: Date; today: Date; events?: Placed<E>[]; first?: number; W: number; small: boolean; look: Look; pick: (day: Date) => void };

export function MonthGrid<E extends CalendarEvent>({ day, shown = day, today, events, first, W, small, look, pick }: Props<E>) {
  const { theme, scale, across } = look;
  const weeks = weeksOf(shown, first);
  const titles = !small && !!events;
  const top = Math.ceil(40 * scale);
  const lane = Math.ceil(21 * scale);
  const tall = titles ? top + LANES * (lane + 2) + Math.ceil(18 * scale) : Math.ceil((events ? 52 : 44) * Math.max(1, scale));
  return (
    <View style={[{ direction: 'ltr' }, titles && { borderWidth: 1, borderColor: theme.border, borderRadius: 12, overflow: 'hidden' }]}>
      <View aria-hidden style={across}>
        {weeks[0].map((d) => <Text key={+d} allowFontScaling={false} numberOfLines={1} style={[txt.small, look.size(12), { flex: 1, textAlign: 'center', paddingVertical: 6, color: theme.muted }]}>{dated(d, { weekday: small ? 'narrow' : 'short' })}</Text>)}
      </View>
      {weeks.map((days) => (
        <View key={+days[0]} style={[across, titles && { borderTopWidth: 1, borderColor: theme.border }]}>
          {days.map((d, i) => {
            const list = events ? onDay(events, d) : [];
            const now = +d === +today;
            const picked = +d === +day;
            return (
              <Pressable key={+d} onPress={() => pick(d)} accessibilityRole="button" accessibilityLabel={events ? spokenDay(d, list.length) : longDay(d)} aria-selected={picked} aria-current={now ? 'date' : undefined}
                style={({ pressed }) => [{ flex: 1, height: tall, alignItems: 'center', justifyContent: titles ? 'flex-start' : 'center', gap: 3, opacity: pressed ? 0.6 : 1 }, titles && { paddingTop: 1, borderLeftWidth: (look.rtl ? 6 - i : i) ? 1 : 0, borderColor: theme.border }]}>
                <DayMark day={d} now={now} picked={picked} out={d.getMonth() !== shown.getMonth()} look={look} />
                {!!events && small && <Dots events={list} look={look} />}
              </Pressable>
            );
          })}
          {titles && <Bars placed={lanes(events, days)} days={days} cell={(W - 2) / 7} top={top} lane={lane} look={look} />}
        </View>
      ))}
    </View>
  );
}

/** One week's titles over its days, each as long as its event. The day under them takes the tap. */
function Bars({ placed, days, cell, top, lane, look }: { placed: Bar<CalendarEvent>[]; days: Date[]; cell: number; top: number; lane: number; look: Look }) {
  const from = (i: number, n: number) => (look.rtl ? 7 - i - n : i) * cell;
  return (
    <View aria-hidden style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, pointerEvents: 'none' }}>
      {placed.filter((p) => p.lane < LANES).map(({ e, lane: n, from: i, to }) => (
        <View key={e.key} style={{ position: 'absolute', top: top + n * (lane + 2), height: lane, left: from(i, to - i + 1) + 2, width: (to - i + 1) * cell - 4 }}>
          <Tint e={e} cut={e.first < days[i]} look={look}>
            <View style={[look.across, { flex: 1, alignItems: 'center', gap: 4, paddingHorizontal: 6 }]}>
              {!e.allDay && e.first >= days[i] && cell >= 120 && <Text allowFontScaling={false} style={[txt.small, look.size(11), { color: look.theme.muted }]}>{timeOf(e.from)}</Text>}
              <View style={{ flex: 1 }}><Title e={e} look={look} size={11} /></View>
            </View>
          </Tint>
        </View>
      ))}
      {days.map((d, i) => {
        const rest = placed.filter((p) => p.lane >= LANES && p.from <= i && p.to >= i).length;
        return !!rest && <Text key={+d} allowFontScaling={false} numberOfLines={1} style={[txt.small, look.size(11), look.side, { position: 'absolute', top: top + LANES * (lane + 2), left: from(i, 1) + 8, width: cell - 14, fontFamily: font.semi, color: look.theme.text }]}>{t('+{count} more', { count: plain(rest) })}</Text>;
      })}
    </View>
  );
}
