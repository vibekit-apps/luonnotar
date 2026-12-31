// charts: a line or bars over time. planOf() works out where everything goes, the two components draw it.
import { memo } from 'react';
import { Text, View } from 'react-native';
import Svg, { G, Line, Path } from 'react-native-svg';
import { txt } from '@/components/ui';
import { clamp, dayKey, labelled, scaleOf, type Row } from './points';
import { DASH, Fills, fillOf, Marker, textureOf, type Look } from './look';
import { t, wideOf, type Sayer } from './say';

const TALL = 164; // from the lowest line to the highest
/** How tall it is, which the phone's text size alone decides: the room is right before the width is known. */
export const tallOf = (scale: number) => { const line = Math.ceil(14 * scale); return line + TALL + line + 8; };

/** A bar with its far end rounded and square where it starts. */
const bar = (x: number, y: number, w: number, h: number, r: number, up: boolean) => (up
  ? `M${x} ${y + h}v${r - h}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`
  : `M${x} ${y}v${h - r}q0 ${r} ${r} ${r}h${w - 2 * r}q${r} 0 ${r} ${-r}v${r - h}z`);

type Input = { rows: Row[]; series: number; bars: boolean; target: number | null; say: Sayer; W: number; scale: number; rtl: boolean };
export function planOf({ rows, series, bars, target, say, W, scale, rtl }: Input) {
  const n = rows.length;
  const font = 11 * scale;
  const line = Math.ceil(14 * scale);
  const H = tallOf(scale);
  const top = line;
  const { lo, hi, ticks } = scaleOf(rows, target, bars);
  const marks = say.axis(ticks);
  const left = Math.min(Math.max(...marks.map((m) => wideOf(m, font))) + 8, W / 2);
  const years = rows[0].date!.getFullYear() !== rows[n - 1].date!.getFullYear();
  const one = dayKey(rows[0].date!) === dayKey(rows[n - 1].date!);
  const names = rows.map((r) => say.shortName(r, years, one));
  const wide = Math.min(W, Math.max(...names.map((name) => wideOf(name, font))));
  // The newest date has room to sit under its own point.
  const right = clamp(Math.ceil(wide / 2 - (bars ? (W - left) / n / 2 : 0)), 6, W / 4);
  const plotW = Math.max(1, W - left - right);
  const slot = plotW / (bars || n < 2 ? n : n - 1);
  const across = (i: number) => left + (bars ? (i + 0.5) * slot : n < 2 ? plotW / 2 : i * slot);
  const mirror = (x: number) => (rtl ? W - x : x);
  const X = (i: number) => mirror(across(i));
  const Y = (v: number) => top + TALL - ((v - lo) / (hi - lo)) * TALL;

  const ink: number[][] = []; // what the target's name must not sit on: [x, y, x, y, half its thickness]
  const thick = clamp(slot - (slot > 4 ? 2 : 0), 1, 24);
  const stacks = !bars ? [] : rows.map((r, i) => {
    let up = 0;
    let down = 0;
    const shapes: { s: number; d: string }[] = [];
    r.values.forEach((v, s) => {
      if (!v) return;
      const from = v > 0 ? up : down;
      if (v > 0) up += v; else down += v;
      let y = Math.min(Y(from), Y(from + v));
      let h = Math.abs(Y(from + v) - Y(from));
      if (from && h > 3) { h -= 2; if (v < 0) y += 2; } // the gap between stacked parts
      const end = !r.values.slice(s + 1).some((u) => (u || 0) * v > 0);
      shapes.push({ s, d: bar(X(i) - thick / 2, y, thick, h, end ? Math.min(4, thick / 2, h) : 0, v > 0) });
    });
    if (up || down) ink.push([across(i), Y(up), across(i), Y(down), thick / 2]);
    return shapes;
  });
  const lines = bars ? [] : Array.from({ length: series }, (_, s) => {
    let d = '';
    const dots: number[] = [];
    const has = (i: number | undefined) => i !== undefined && rows[i].values[s] !== null;
    const own = rows.map((_, i) => i).filter((i) => has(i) || rows[i].gaps[s]); // a day only another series has is passed over
    own.forEach((i, k) => {
      const v = rows[i].values[s];
      if (v === null) return;
      const open = has(own[k - 1]); // a day with nothing recorded breaks the line
      d += `${open ? 'L' : 'M'}${X(i)} ${Y(v)}`;
      const from = open ? own[k - 1] : i;
      ink.push([across(from), Y(rows[from].values[s]!), across(i), Y(v), 5]);
      if (n <= 31 || (!open && !has(own[k + 1]))) dots.push(i);
    });
    return { d, dots };
  });

  // The target's name goes where nothing is drawn: from the newest end back, over the line and then under it.
  let goal = null;
  if (target !== null) {
    const name = t('Target {amount}', { amount: say.value(target) });
    const long = Math.min(wideOf(name, font), plotW);
    const y = Y(target);
    const last = W - right - long / 2;
    const first = Math.min(last, left + long / 2);
    const crossed = (x: number, from: number) => ink.filter(([xa, ya, xb, yb, half]) => {
      const a = Math.max(xa, x - long / 2 - half);
      const b = Math.min(xb, x + long / 2 + half);
      if (a > b) return false;
      const ys = xb > xa ? [a, b].map((at) => ya + ((yb - ya) * (at - xa)) / (xb - xa)) : [ya, yb];
      const near = Math.min(half, 5);
      return Math.max(...ys) + near > from + 2 && Math.min(...ys) - near < from + line;
    }).length;
    let best: { x: number; from: number; hits: number } | null = null;
    for (let k = 0; k <= 12 && !(best && !best.hits); k += 1) {
      const x = last - ((last - first) * k) / 12;
      for (const from of y + 3 + line <= top + TALL ? [y - line, y + 3] : [y - line]) {
        const hits = crossed(x, from);
        if (!best || hits < best.hits) best = { x, from, hits };
      }
    }
    goal = { name, y, from: best!.from, left: mirror(best!.x) - long / 2, wide: long, hits: best!.hits };
  }

  return {
    rows, bars, series, W, H, font, line, rtl, stacks, lines, goal,
    foot: top + TALL, top, x1: mirror(left), x2: mirror(W - right),
    rules: ticks.map((v, i) => ({ y: Y(v), zero: v === 0, text: marks[i] })),
    side: { left: rtl ? W - left + 6 : 0, wide: Math.max(0, left - 6) },
    under: labelled(n, wide, W, across).map(({ i, x }) => ({ i, text: names[i], left: mirror(x) - wide / 2, wide })),
    X, Y,
    hit: (x: number) => clamp(bars ? Math.floor((mirror(x) - left) / slot) : Math.round((mirror(x) - left) / slot), 0, n - 1),
  };
}
export type Plan = ReturnType<typeof planOf>;

/** Everything but the point being read, so a finger moving over it redraws only that. `faded` while one bar is being read. */
export const Drawing = memo(function Drawing({ plan: p, look, id, faded }: { plan: Plan; look: Look; id: string; faded: boolean }) {
  const label = [txt.small, { position: 'absolute', fontSize: p.font, lineHeight: p.line, color: look.muted, writingDirection: p.rtl ? 'rtl' : 'ltr' }] as const;
  return (
    <>
      <Svg width={p.W} height={p.H}>
        <Fills look={look} id={id} need={p.bars ? Array.from({ length: p.series }, (_, i) => ({ i, texture: textureOf(i) })) : []} />
        {p.rules.map((r) => <Line key={r.y} x1={p.x1} x2={p.x2} y1={r.y} y2={r.y} stroke={look.text} strokeWidth={1} opacity={r.zero ? 0.45 : 0.14} />)}
        <G opacity={faded ? 0.4 : 1}>
          {p.stacks.map((shapes, i) => shapes.map(({ s, d }) => <Path key={`${p.rows[i].key} ${s}`} d={d} fill={fillOf(look, id, s, textureOf(s))} />))}
        </G>
        {p.lines.map(({ d }, s) => !!d && <Path key={s} d={d} fill="none" stroke={look.colors[s]} strokeWidth={2} strokeDasharray={DASH[s]} strokeLinejoin="round" strokeLinecap="round" />)}
        {p.lines.map(({ dots }, s) => dots.map((i) => <Marker key={`${s} ${p.rows[i].key}`} i={s} x={p.X(i)} y={p.Y(p.rows[i].values[s]!)} r={4} look={look} />))}
        {!!p.goal && <Line x1={p.x1} x2={p.x2} y1={p.goal.y} y2={p.goal.y} stroke={look.text} strokeWidth={1.5} strokeDasharray="6 4" opacity={0.75} />}
      </Svg>
      {p.rules.map((r) => <Text key={r.y} allowFontScaling={false} numberOfLines={1} style={[label, { left: p.side.left, width: p.side.wide, top: r.y - p.line / 2, textAlign: p.rtl ? 'left' : 'right' }]}>{r.text}</Text>)}
      {p.under.map((u) => <Text key={p.rows[u.i].key} allowFontScaling={false} numberOfLines={1} style={[label, { left: u.left, width: u.wide, top: p.foot + 8, textAlign: 'center' }]}>{u.text}</Text>)}
      {!!p.goal && <Text allowFontScaling={false} numberOfLines={1} style={[label, { left: p.goal.left, width: p.goal.wide, top: p.goal.from, textAlign: 'center', color: look.text }, p.goal.hits > 0 && { backgroundColor: look.paper }]}>{p.goal.name}</Text>}
    </>
  );
});

/** The point being read: its bar at full strength, or a line down to its day with larger dots. */
export function Picked({ plan: p, at, look, id }: { plan: Plan; at: number; look: Look; id: string }) {
  return (
    <View style={{ position: 'absolute', left: 0, top: 0 }}>
      <Svg width={p.W} height={p.H}>
        <Fills look={look} id={id} need={p.bars ? Array.from({ length: p.series }, (_, i) => ({ i, texture: textureOf(i) })) : []} />
        {p.bars ? p.stacks[at].map(({ s, d }) => <Path key={s} d={d} fill={fillOf(look, id, s, textureOf(s))} />)
          : <Line x1={p.X(at)} x2={p.X(at)} y1={p.top} y2={p.foot} stroke={look.text} strokeWidth={1} opacity={0.5} />}
        {!p.bars && p.rows[at].values.map((v, s) => v !== null && <Marker key={s} i={s} x={p.X(at)} y={p.Y(v)} r={5.5} look={look} />)}
      </Svg>
    </View>
  );
}
