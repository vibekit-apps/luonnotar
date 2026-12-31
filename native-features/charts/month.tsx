// charts: a month, a square a day.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { txt } from '@/components/ui';
import { flow } from '@/native-features/words';
import { dayKey, daysIn, move, START, sumOf, toDate, weekStart } from './points';
import type { Look } from './look';
import type { Common } from './named';
import { t } from './say';
import { Plot, Reading, usePicked } from './touch';

const WIDE = 322; // seven days of 46
export type Level = 'full' | 'some' | 'zero' | 'none' | 'later';

function Day({ text, level, now, picked, look, size }: { text: string; level: Level; now: boolean; picked: boolean; look: Look; size: number }) {
  const color = look.colors[0];
  const edge = level === 'some' ? { borderWidth: 2, borderColor: color } : level === 'zero' || level === 'none' ? { borderWidth: 1, borderColor: look.text, opacity: level === 'zero' ? 0.75 : 0.28 } : null;
  return (
    <View style={{ flex: 1, aspectRatio: 1, alignItems: 'center', justifyContent: 'center' }}>
      {(level === 'full' || level === 'some') && <View style={[styles.day, { backgroundColor: color, opacity: level === 'some' ? 0.3 : 1 }]} />}
      {!!edge && <View style={[styles.day, edge]} />}
      {now && <View style={[styles.ring, { borderColor: look.text }]} />}
      {picked && <View style={[styles.ring, { borderColor: look.text, borderStyle: 'dashed', margin: -1 }]} />}
      <Text allowFontScaling={false} style={[txt.small, { fontSize: size, lineHeight: Math.ceil(size * 1.4), color: level === 'full' ? look.on : look.text, opacity: level === 'later' ? 0.4 : 1 }]}>{text}</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  day: { position: 'absolute', left: 2, right: 2, top: 2, bottom: 2, borderRadius: 8 },
  ring: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 9, borderWidth: 2 },
});

export function Month({ rows, target, say, look, W, scale, title, month, first, unit }: Common & { month?: string | Date; first?: number; unit: string }) {
  // Once for the rows, not again for every day a finger passes over: they may be many.
  const days = useMemo(() => {
    const sums = new Map<string, number>();
    for (const r of rows) { const v = sumOf(r); if (r.date && v !== null) { const key = dayKey(r.date); sums.set(key, (sums.get(key) || 0) + v); } }
    return sums;
  }, [rows]);
  const today = START.day(new Date());
  const asked = START.month(toDate(month) || today);
  // The month a person went to stays until the app asks for another one.
  const [went, setWent] = useState<{ to: Date; from: number } | null>(null);
  const shown = went && went.from === asked.getTime() ? went.to : asked;
  const months = [...days.keys()].map((key) => START.month(toDate(key)!).getTime());
  const oldest = Math.min(...months);
  const newest = Math.max(...months, START.month(today).getTime());
  const can = (n: number) => (n < 0 ? shown.getTime() > oldest : shown.getTime() < newest);
  const turn = (n: number) => { if (can(n)) setWent({ to: move('month', shown, n), from: asked.getTime() }); };

  const length = daysIn(shown);
  const lead = (shown.getDay() - weekStart(first) + 7) % 7;
  const values = [...days.values()];
  const yesNo = !unit && !((target || 0) > 1) && values.every((v) => v === 0 || v === 1);
  const need = target && target > 0 ? target : Math.max(0, ...values) * 0.67;
  const amount = (v: number | null) => (v === null || !yesNo ? say.amount(v) : v ? t('Done') : t('Not done'));
  const list = Array.from({ length }, (_, i) => {
    const date = move('day', shown, i);
    const value = days.get(dayKey(date)) ?? null; // null: nothing was recorded, which is not 0
    const later = date > today && value === null;
    const level: Level = later ? 'later' : value === null ? 'none' : value <= 0 ? 'zero' : value >= need ? 'full' : 'some';
    const name = say.longName({ date, by: 'day', name: '' });
    return { key: dayKey(date), date, value, later, level, text: later ? name : `${name}: ${amount(value)}` };
  });
  const [at, pick] = usePicked(list.map((d) => d.key));
  const rest = t('Days: {n}', { n: list.filter((d) => (d.value || 0) > 0).length });
  const { rtl, row } = flow();
  const wide = Math.min(WIDE, W || WIDE);
  const cell = wide / 7;
  const small = Math.min(12 * scale, cell * 0.42);
  const head = Math.ceil(small * 1.6);
  const flat = rtl ? 'row-reverse' : 'row'; // in Plot, which always runs from the left
  const weeks = Math.ceil((lead + length) / 7);
  const name = say.dated(shown, { month: 'long', year: 'numeric' });
  const arrow = (n: -1 | 1, label: string) => (
    <Pressable onPress={() => turn(n)} disabled={!can(n)} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !can(n) }}
      style={{ minWidth: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: can(n) ? 1 : 0.3 }}>
      <Ionicons name={n < 0 !== rtl ? 'chevron-back' : 'chevron-forward'} size={20} color={look.text} />
    </Pressable>
  );
  return (
    <View style={{ gap: 6 }}>
      <Reading text={at < 0 ? rest : list[at].text} longest={[rest, ...list.map((d) => d.text)]} W={W} look={look} quiet />
      <View style={[row, { width: '100%', maxWidth: WIDE, alignSelf: 'center', alignItems: 'center' }]}>
        {arrow(-1, t('Previous month'))}
        <Text style={[txt.small, { flex: 1, textAlign: 'center', color: look.text }]}>{name}</Text>
        {arrow(1, t('Next month'))}
      </View>
      <Plot wide={wide} tall={undefined} label={`${title}. ${name}. ${rest}.`} reading={at < 0 ? rest : list[at].text} count={length} at={at} pick={pick} rtl={rtl} step={7} turn={turn}
        start={list.reduce((last, d, i) => (d.later ? last : i), 0)}
        hit={(x, y) => {
          const across = Math.floor(x / cell);
          const i = Math.floor((y - head) / cell) * 7 + (rtl ? 6 - across : across) - lead;
          return across >= 0 && across < 7 && y >= head && i >= 0 && i < length ? i : -1;
        }}>
        <View style={{ flexDirection: flat, height: head }}>
          {Array.from({ length: 7 }, (_, i) => <Text key={i} allowFontScaling={false} style={[txt.small, { flex: 1, textAlign: 'center', fontSize: small, lineHeight: head, color: look.muted }]}>{say.dated(move('day', shown, i - lead), { weekday: 'narrow' })}</Text>)}
        </View>
        {Array.from({ length: weeks }, (_, w) => (
          <View key={w} style={{ flexDirection: flat }}>
            {Array.from({ length: 7 }, (_, i) => {
              const day = list[w * 7 + i - lead];
              return day ? <Day key={i} text={say.plain(day.date.getDate())} level={day.level} now={day.date.getTime() === today.getTime()} picked={list[at] === day} look={look} size={small} /> : <View key={i} style={{ flex: 1, aspectRatio: 1 }} />;
            })}
          </View>
        ))}
      </Plot>
    </View>
  );
}
