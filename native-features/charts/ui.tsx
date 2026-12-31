// charts: line, bar, ring and month charts of the app's numbers, drawn on the phone.
//
// Import this file only when "charts" is on in native-features/flags.json.
//
//   import { Chart, byDay, byWeek, byMonth } from '@/native-features/charts/ui';
//   <Card>
//     <Chart kind="bars" title="Minutes a week" unit="min"
//       points={byWeek(workouts, { date: 'doneAt', value: 'minutes', last: 8, empty: 0 })} />
//   </Card>
//   <Chart kind="ring" title="Water today" unit="ml" value={1200} target={2000} />
//   <Chart kind="ring" title="Spending" unit="USD" points={[{ label: 'Food', value: 320 }, { label: 'Rent', value: 900 }]} />
//   <Chart kind="month" title="Meditation" points={byDay(sessions, { date: 'at' })} />
//   <Chart title="In and out" series={[{ name: 'In', points: … }, { name: 'Out', points: … }]} />
//
// kind    line (when none is given), bars, ring or month
// points  [{ date, value }], or [{ label, value }] for a bar each. A date is '2026-03-01', a Date or a time as a number (below). value: null
//         is a day with nothing recorded: a line has a gap there. It is not the same as 0.
// series  two or three of these in one chart, each with a name, in place of points
// value   one number, for a ring with a target
// unit    written after the number ('kg'); a currency code ('USD') writes money
// target  a line to reach; for a ring what a full one is; for a month what a full day is
// month   the month to open at ('2026-03'); weekStart 0 to 6, 0 is Sunday (else the way the person's country does it)
// colors  instead of the app's accent and the three after it, in the order of the series or parts
//
// byDay, byWeek and byMonth add rows up into points, in the person's own days: { date, value } name the row's fields (or are
// functions), no value counts the rows, last: 8 is the 8 newest up to now, from and to are dates, empty: 0 for days with no row
// (leave it out where nothing recorded is not 0, as with a weight), how: 'sum', 'average', 'last' or 'max'.
//
// Give it every row there is: points with the same date or name are added up first, and a ring, a month and a total count them all.
// A time as a number is in milliseconds, or in seconds as some databases keep it: a number under 100,000,000,000 is taken as
// seconds. In milliseconds that is a day before March 1973, so give days that old as text or a Date.
// A date with a time of day is a point of its own, so two readings of one day stay two, with their times: for one a day use byDay with `how`. Then
// at most 1000 are drawn, and byDay, byWeek and byMonth give at most 1000: the newest (of names the last), the oldest are left out.
//
// It is as wide as what holds it and as tall as it needs, so it goes in a Screen with `scroll`, a Card around it. It only draws:
// load the numbers in your screen, show a Skeleton until they are there, and it moves on by itself when they change.
// A tap or a drag reads a point; a screen reader reads them one by one.
//
// Its words follow LANGUAGE in native-features/words.ts. Set it to the app's language, and give it titles in that language.
import { useId, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { PixelRatio, Text, View } from 'react-native';
import { txt } from '@/components/ui';
import { useTheme } from '@/lib/theme';
import { flow } from '@/native-features/words';
import { lookOf, Names } from './look';
import { Month } from './month';
import { ByName, Ring, ringSize, type Common } from './named';
import { Drawing, Picked, planOf, tallOf } from './overtime';
import { clamp, newest, num, rowsOf, sumOf, type Point, type Series } from './points';
import { sayer, t } from './say';
import { Plot, Reading, usePicked } from './touch';

export { byDay, byMonth, byWeek } from './points';

const KINDS = { line: 'line', bars: 'bars', bar: 'bars', ring: 'ring', donut: 'ring', pie: 'ring', month: 'month' } as const;
export type ChartProps = {
  kind?: keyof typeof KINDS;
  title?: string;
  points?: Point[];
  series?: Series[];
  value?: number | null;
  unit?: string;
  target?: number | null;
  month?: string | Date;
  weekStart?: number;
  colors?: string[];
};

function OverTime({ rows, names, target, say, look, id, W, scale, title, bars }: Common & { bars: boolean }) {
  const { rtl } = flow();
  const keys = useMemo(() => rows.map((r) => r.key), [rows]);
  const [at, pick] = usePicked(keys);
  const plan = useMemo(() => (W ? planOf({ rows, series: names.length, bars, target, say, W, scale, rtl }) : null), [rows, names.length, bars, target, say, W, scale, rtl]);
  const { ends, longest } = useMemo(() => {
    const sums = rows.map((r) => (names.length > 1 && !bars ? Math.max(...r.values.map((v) => v ?? -Infinity)) : sumOf(r) ?? -Infinity));
    const some = rows.filter((_, i) => sums[i] > -Infinity);
    const least = names.length > 1 && !bars ? some.flatMap((r) => r.values.filter((v) => v !== null)) : some.map((r) => sumOf(r)!);
    const low = least.reduce((a, b) => Math.min(a, b));
    const high = Math.max(...sums);
    return { ends: { low: say.value(low), high: say.value(high) }, longest: [rows[sums.indexOf(high)], some[some.length - 1]].map((r) => say.sentence(r, names)) };
  }, [rows, names, bars, say]);
  const tall = tallOf(scale);
  let last = rows.length - 1;
  while (last > 0 && sumOf(rows[last]) === null) last -= 1;
  const text = say.sentence(rows[at] ?? rows[last], names);
  return (
    <View style={{ gap: 8 }}>
      <Reading text={text} longest={[...longest, text]} W={W} look={look} quiet />
      {!plan ? <View style={{ height: tall }} /> : (
        <Plot wide={W} tall={tall} label={t('{title}. Lowest {low}, highest {high}.', { title, ...ends })} reading={text} count={rows.length} at={at} pick={pick} hit={plan.hit} start={last} rtl={rtl}>
          <Drawing plan={plan} look={look} id={id} faded={bars && at >= 0} />
          {at >= 0 && <Picked plan={plan} at={at} look={look} id={`${id}p`} />}
        </Plot>
      )}
      <Names names={names} line={!bars} look={look} id={id} />
    </View>
  );
}

export function Chart({ kind: asked = 'line', title = '', points, series, value, unit = '', target: goal, month, weekStart, colors }: ChartProps) {
  const th = useTheme();
  const id = `c${useId().replace(/\W/g, '')}`;
  const kind = KINDS[asked] || 'line';
  const target = num(goal);
  const over = kind === 'line' || kind === 'bars';
  const { rows, names, days } = useMemo(() => {
    const given = value !== undefined ? [{ points: [{ label: title, value }] }] : Array.isArray(series) ? series.slice(0, 3) : [{ points: points || [] }];
    const many = given.length > 1;
    const all = rowsOf(given);
    const days = over && all.every((r) => r.date);
    return { days, rows: days ? newest(all) : all, names: given.map((s, i) => String((s as Series)?.name || (many ? t('Value {n}', { n: i + 1 }) : ''))) };
  }, [points, series, value, title, over]);
  const whole = [target, ...rows.flatMap((r) => r.values)].every((v) => v === null || Number.isInteger(v));
  const say = useMemo(() => sayer(unit, whole), [unit, whole]);
  const single = names.length < 2 && (kind !== 'ring' || rows.length === 1);
  const look = useMemo(() => lookOf(th, single, colors), [th, single, colors]);

  const box = useRef<ComponentRef<typeof View>>(null);
  const read = () => clamp(PixelRatio.getFontScale(), 0.85, 2);
  const [size, setSize] = useState(() => ({ W: 0, scale: read() }));
  const measured = (wide: number | undefined) => {
    const [W, scale] = [Math.floor(wide || 0), read()];
    if (W && (W !== size.W || scale !== size.scale)) setSize({ W, scale });
  };
  // Before the first picture is on the screen, so nothing is seen to come in late.
  useLayoutEffect(() => {
    const el = box.current as unknown as { getBoundingClientRect?: () => { width: number } } | null;
    measured(el?.getBoundingClientRect?.().width);
  }, []);

  const some = rows.filter((r) => sumOf(r) !== null);
  const progress = (target || 0) > 0 && rows.length === 1;
  const ready = some.length > 0 && (kind !== 'ring' || progress || some.some((r) => sumOf(r)! > 0)) && (kind !== 'month' || some.some((r) => r.date));
  const common: Common = { rows, names, target, say, look, id, W: size.W, scale: size.scale, title: title || t('Chart') };
  return (
    <View ref={box} onLayout={(e) => measured(e.nativeEvent.layout.width)} style={{ alignSelf: 'stretch', gap: 6 }}>
      {!!title && <Text accessibilityRole="header" style={[txt.label, flow().text, { color: look.text }]}>{title}</Text>}
      {!ready ? (
        <View style={{ height: over ? tallOf(size.scale) + 28 : ringSize(size.W) + 30, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={[txt.small, { color: look.muted, textAlign: 'center' }]}>{t('Nothing to show yet')}</Text>
        </View>
      ) : kind === 'ring' ? <Ring {...common} />
        : kind === 'month' ? <Month {...common} rows={some} month={month} first={weekStart} unit={unit} />
        : days ? <OverTime {...common} bars={kind === 'bars'} />
        : <ByName {...common} />}
    </View>
  );
}
