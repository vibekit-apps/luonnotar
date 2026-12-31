// calendar: a week or a day by its hours. A phone has a strip of the week and one day's hours under it.
import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { font, txt } from '@/components/ui';
import { clock, dayColumns, HOUR, lanes, LANES, onDay, opensAt, weekOf, type CalendarEvent, type Placed, type Slot } from './place';
import { DayMark, Dots, Tint, Title, useSwipe, waysIn, type Look, type Picks } from './look';
import { dated, longDay, plain, spokenDay, t, timeOf, whenOf } from './say';

type Props<E extends CalendarEvent> = Picks<E> & {
  week: boolean; day: Date; today: Date; minute: number; events: Placed<E>[]; first?: number; W: number; small: boolean; look: Look;
  seek: number | null; go: (day: Date) => void; turn: (n: 1 | -1, by: 'week' | 'day') => void; more: (day: Date) => void; add?: (day: Date, time: string) => void;
};

/** The names of a week's days, today and the picked one marked. */
function Heads<E extends CalendarEvent>({ days, day, today, events, small, look, go }: Pick<Props<E>, 'day' | 'today' | 'events' | 'small' | 'look' | 'go'> & { days: Date[] }) {
  return days.map((d) => {
    const list = onDay(events, d);
    return (
      <Pressable key={+d} onPress={() => go(d)} accessibilityRole="button" accessibilityLabel={spokenDay(d, list.length)} aria-selected={+d === +day} aria-current={+d === +today ? 'date' : undefined} style={({ pressed }) => ({ flex: 1, minHeight: 60, alignItems: 'center', justifyContent: 'center', gap: 2, opacity: pressed ? 0.6 : 1 })}>
        <Text allowFontScaling={false} numberOfLines={1} style={[txt.small, look.size(12), { color: look.theme.muted }]}>{dated(d, { weekday: small ? 'narrow' : 'short' })}</Text>
        <DayMark day={d} now={+d === +today} picked={small && +d === +day} look={look} />
        {small && <Dots events={list} look={look} />}
      </Pressable>
    );
  });
}

export function Hours<E extends CalendarEvent>({ week, day, today, minute, events, first, W, small, look, seek, go, turn, more, add, ...ways }: Props<E>) {
  const { theme, scale, across } = look;
  const days = week && !small ? weekOf(day, first) : [day];
  const hour = Math.ceil(88 * Math.max(1, scale)); // so half an hour can be hit with a finger
  const px = hour / HOUR;
  const gut = Math.ceil(54 * scale);
  const cell = Math.max(40, (W - 2 - gut) / days.length);
  const window = small ? 460 : 600;
  const x = (i: number) => (look.rtl ? days.length - 1 - i : i) * cell;

  const slots = days.map((d) => dayColumns(events, d, Math.max(2, Math.floor(cell / 48))));
  const starts = slots.flat().map((p) => (p.e && p.from === 0 && p.to > HOUR ? p.to - HOUR : p.from)); // one from the day before: its last hour
  const at = days.findIndex((d) => +d === +today);

  // It opens near now or at the first event, and stays where the person scrolled while that still shows something.
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const top = useRef<number | null>(null);
  const [hid, setHid] = useState(0); // the hours scrolled past: a long event says its title below them
  const seen = (y: number) => { const n = Math.floor(y / hour) * hour; setHid(n); top.current = y; };
  const put = () => { if (top.current !== null) scroll.current?.scrollTo({ y: top.current, animated: false }); };
  const page = `${+days[0]} ${days.length} ${seek}`;
  useLayoutEffect(() => {
    const y = top.current;
    const shows = y !== null && starts.some((from) => from * px > y - 60 * px && from * px < y + window - 40);
    if (seek !== null) seen(Math.max(0, seek * px - window / 3));
    else if (y === null || (at < 0 && starts.length && !shows)) seen(opensAt(starts, at < 0 ? null : minute, window / px) * px);
    put();
    // Only where another page is shown: new data or a passing minute leaves the hours where they are.
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  const bars = lanes(events.filter((e) => e.bar), days);
  const most = small ? 2 : LANES;
  const strip = useSwipe((n) => turn(n, 'week'));
  const body = useSwipe((n) => turn(n, week && !small ? 'week' : 'day'));
  const bar = small ? 44 : 34;
  const depth = Math.min(most, bars.reduce((n, p) => Math.max(n, p.lane + 1), 0));
  const rest = days.map((_, i) => bars.filter((p) => p.lane >= most && p.from <= i && p.to >= i).length);
  const line = { borderColor: theme.border };
  return (
    <View style={{ direction: 'ltr', gap: 8 }}>
      {week && small && <View {...strip} style={across}><Heads days={weekOf(day, first)} {...{ day, today, events, small, look, go }} /></View>}
      <View {...body} style={[line, { borderWidth: 1, borderRadius: 12, overflow: 'hidden' }]}>
        {week && !small && <View style={[across, line, { borderBottomWidth: 1 }]}><View style={{ width: gut }} /><Heads days={days} {...{ day, today, events, small, look, go }} /></View>}
        {depth > 0 && (
          <View style={[across, line, { borderBottomWidth: 1, height: depth * (bar + 2) + 4 + (rest.some(Boolean) ? 44 : 0) }]}>
            <Text allowFontScaling={false} numberOfLines={2} style={[txt.small, look.size(10), { width: gut, paddingVertical: 6, paddingHorizontal: 1, textAlign: 'center', color: theme.muted }]}>{t('All day')}</Text>
            <View style={{ flex: 1 }}>
              {bars.filter((p) => p.lane < most).map(({ e, lane, from, to }) => (
                <Pressable key={e.key} {...waysIn(e, ways)} style={({ pressed }) => ({ position: 'absolute', top: 3 + lane * (bar + 2), height: bar, left: x(look.rtl ? to : from) + 2, width: (to - from + 1) * cell - 4, opacity: pressed ? 0.6 : 1 })}>
                  <Tint e={e} cut={e.first < days[from]} look={look}><View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 8 }}><Title e={e} look={look} size={13} /></View></Tint>
                </Pressable>
              ))}
              {rest.map((n, i) => !!n && <More key={+days[i]} n={n} look={look} onPress={() => more(days[i])} style={{ left: x(i), width: cell, height: 44, bottom: 0 }} />)}
            </View>
          </View>
        )}
        <ScrollView ref={scroll} nestedScrollEnabled style={{ height: window }} onLayout={put} scrollEventThrottle={100} onScroll={(e) => seen(e.nativeEvent.contentOffset.y)}>
          <View style={[across, { height: 24 * hour }]}>
            <View aria-hidden style={{ width: gut }}>
              {Array.from({ length: 23 }, (_, h) => <Text key={h} allowFontScaling={false} numberOfLines={1} style={[txt.small, look.size(11), { position: 'absolute', left: 2, right: 4, top: (h + 1) * hour - Math.ceil(8 * scale), textAlign: look.rtl ? 'left' : 'right', color: theme.muted }]}>{timeOf((h + 1) * HOUR)}</Text>)}
            </View>
            <View style={{ flex: 1 }}>
              {Array.from({ length: 24 }, (_, h) => (
                <View key={h} style={[across, line, { height: hour, borderTopWidth: h ? 1 : 0 }]}>
                  {days.map((d) => {
                    const edge = [line, look.rtl ? { borderRightWidth: 1 } : { borderLeftWidth: 1 }, { flex: 1 }];
                    return add ? <Pressable key={+d} onPress={() => add(d, clock(h * HOUR))} accessibilityRole="button" accessibilityLabel={`${t('Add')}: ${longDay(d)}, ${timeOf(h * HOUR)}`} style={({ pressed }) => [edge, pressed && { backgroundColor: theme.border }]} /> : <View key={+d} style={edge} />;
                  })}
                </View>
              ))}
              {slots.map((list, i) => list.map((p) => {
                const wide = (cell * p.wide) / p.cols;
                const left = x(i) + (look.rtl ? cell - (cell * p.col) / p.cols - wide : (cell * p.col) / p.cols);
                const box = { top: p.from * px, height: (p.to - p.from) * px - 1, left: left + 1, width: wide - 2 };
                return p.e ? <Block key={`${+days[i]} ${p.e.key}`} p={p} e={p.e} day={days[i]} hid={hid} box={box} look={look} {...ways} /> : <More key={`${+days[i]} ${p.from}`} n={p.rest} look={look} onPress={() => more(days[i])} style={box} />;
              }))}
              {at >= 0 && (
                <View aria-hidden style={{ position: 'absolute', left: x(at), width: cell, top: minute * px - 1, borderTopWidth: 2, borderColor: theme.danger, pointerEvents: 'none' }}>
                  <View style={[{ position: 'absolute', top: -6, height: 10, aspectRatio: 1, borderRadius: 5, backgroundColor: theme.danger }, look.rtl ? { right: 0 } : { left: 0 }]} />
                </View>
              )}
            </View>
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

type Box = { left: number; width: number; height: number; top?: number; bottom?: number };
/** Those that have no room beside the others: a tap lists the whole day. */
function More({ n, look, onPress, style }: { n: number; look: Look; onPress: () => void; style: Box }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={t('+{count} more', { count: plain(n) })} style={[{ position: 'absolute', alignItems: 'center', justifyContent: 'flex-start', paddingTop: 6, borderRadius: 5, borderWidth: 1, borderColor: look.theme.border, backgroundColor: look.theme.card }, style]}>
      <Text allowFontScaling={false} style={[txt.small, look.size(12), { fontFamily: font.bold, color: look.theme.text }]}>{`+${plain(n)}`}</Text>
    </Pressable>
  );
}
function Block<E extends CalendarEvent>({ p, e, day, hid, box, look, ...ways }: { p: Slot<E>; e: Placed<E>; day: Date; hid: number; box: Box & { top: number }; look: Look } & Picks<E>) {
  const lane = Math.ceil(17 * look.scale);
  const past = Math.max(0, Math.min(hid - box.top, box.height - 3 * lane)); // its title stays in sight while a long one is scrolled by
  const tall = box.height - past;
  const timed = tall >= 2.5 * lane && box.width >= 64; // else the hours beside it say when
  const when = e.first < day ? t('Until {time}', { time: timeOf(e.to) }) : box.width < 130 || e.last > day ? timeOf(e.from) : whenOf(e, true);
  return (
    <Pressable {...waysIn(e, ways)} style={({ pressed }) => [{ position: 'absolute', opacity: pressed ? 0.6 : 1 }, box]}>
      <Tint e={e} look={look}>
        <View style={{ paddingTop: past + 3, paddingHorizontal: box.width < 64 ? 5 : 8 }}>
          <Title e={e} look={look} size={box.width < 64 ? 11 : 13} lines={Math.max(1, Math.floor((tall - (timed ? lane : 0) - 6) / Math.ceil(13 * look.scale * 1.35)))} />
          {timed && <Text allowFontScaling={false} numberOfLines={1} style={[txt.small, look.size(11), look.side, { color: look.theme.text }]}>{when}</Text>}
        </View>
      </Tint>
    </Pressable>
  );
}
