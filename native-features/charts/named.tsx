// charts: a bar for each name, and a ring.
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { font, txt } from '@/components/ui';
import { flow } from '@/native-features/words';
import { clamp, newest, partsOf, sumOf, type Row } from './points';
import { Fills, fillOf, Names, Swatch, textureOf, type Look, type Texture } from './look';
import { t, wideOf, type Sayer } from './say';
import { Plot, Reading, usePicked } from './touch';

export type Common = { rows: Row[]; names: string[]; target: number | null; say: Sayer; look: Look; id: string; W: number; scale: number; title: string };

export function ByName({ rows: every, names, target, say, look, id, W }: Common) {
  const rows = newest(every);
  const [at, pick] = usePicked(rows.map((r) => r.key));
  const { rtl, row, text } = flow();
  const size = (r: Row) => r.values.reduce<number>((a, v) => a + Math.abs(v || 0), 0);
  const top = Math.max(Math.abs(target || 0), ...rows.map(size)) || 1;
  const all = `${t('Total: {amount}', { amount: say.value(every.reduce((a, r) => a + (sumOf(r) || 0), 0)) })}${target === null ? '' : ` · ${t('Target {amount}', { amount: say.value(target) })}`}`;
  const goal = target === null ? null : clamp((Math.abs(target) / top) * W, 1, W - 1);
  return (
    <View style={{ gap: 4 }}>
      <Reading text={at < 0 ? all : say.sentence(rows[at], names)} longest={[all, ...rows.map((r) => say.sentence(r, names))]} W={W} look={look} />
      {rows.map((r, i) => {
        let used = 0;
        const parts = r.values.map((v, s) => {
          if (!v) return null;
          const long = (Math.abs(v) / top) * W;
          const wide = Math.max(2, long - (s < r.values.length - 1 ? 2 : 0));
          const x = rtl ? W - used - wide : used;
          used += long;
          return <Rect key={s} x={x} y={2} width={wide} height={10} rx={3} fill={fillOf(look, id, s, textureOf(s))} />;
        });
        const amount = sumOf(r);
        return (
          <Pressable key={r.key} onPress={() => pick(i === at ? -1 : i)} accessibilityRole="button" accessibilityLabel={say.sentence(r, names)} accessibilityState={{ selected: i === at }}
            style={{ minHeight: 44, justifyContent: 'center', gap: 4, opacity: at < 0 || i === at ? 1 : 0.5 }}>
            <View style={[row, { gap: 12, alignItems: 'flex-end' }]}>
              <Text style={[txt.small, text, { flex: 1, color: look.text }]}>{say.longName(r)}</Text>
              <Text style={[txt.small, { maxWidth: '70%', fontFamily: font.semi, color: amount === null ? look.muted : look.text, fontVariant: ['tabular-nums'] }]}>{say.amount(amount)}</Text>
            </View>
            <View style={{ height: 14 }}>
              {W > 0 && (
                <Svg width={W} height={14}>
                  <Fills look={look} id={id} need={r.values.map((_, s) => ({ i: s, texture: textureOf(s) }))} />
                  {parts}
                  {goal !== null && <Line x1={rtl ? W - goal : goal} x2={rtl ? W - goal : goal} y1={0} y2={14} stroke={look.text} strokeWidth={2} />}
                </Svg>
              )}
            </View>
          </Pressable>
        );
      })}
      <Names names={names} look={look} id={id} />
    </View>
  );
}

const TURN = 2 * Math.PI;
/** A piece of a ring, from one share of a turn to another, clockwise from the top. */
function piece(mid: number, out: number, inn: number, from: number, to: number): string {
  if (to - from > 0.9999) return `M${mid} ${mid - out}a${out} ${out} 0 1 1 -0.01 0zM${mid} ${mid - inn}a${inn} ${inn} 0 1 0 0.01 0z`;
  const at = (r: number, f: number) => `${(mid + r * Math.sin(f * TURN)).toFixed(3)} ${(mid - r * Math.cos(f * TURN)).toFixed(3)}`;
  const big = to - from > 0.5 ? 1 : 0;
  return `M${at(out, from)}A${out} ${out} 0 ${big} 1 ${at(out, to)}L${at(inn, to)}A${inn} ${inn} 0 ${big} 0 ${at(inn, from)}z`;
}
export const ringSize = (W: number) => Math.min(200, W || 200);

export function Ring({ rows: all, target, say, look, id, W, scale, title }: Common) {
  const rows = all.map((r) => ({ key: r.key, name: say.longName(r), value: sumOf(r) || 0 }));
  const progress = target !== null && target > 0 && rows.length === 1;
  const parts = progress ? [] : partsOf(rows, t('Other'));
  const [picked, pick] = usePicked(parts.map((p) => p.key));
  const { row, text } = flow();
  const size = ringSize(W);
  const mid = size / 2;
  const out = mid - 2;
  const inn = Math.max(1, out - 28);
  const total = parts.reduce((a, p) => a + p.value, 0);

  // As large as it can be and stand clear of the ring. Too small to read, it is left out: the line above has it.
  const middle = (words: string, name = '') => {
    const most = Math.min(22 * scale, (2 * inn * 0.86) / wideOf(words, 1));
    if (most < 9) return null;
    const under = 11 * scale;
    const room = 2 * Math.sqrt(Math.max(0, inn ** 2 - (most * 0.6 + under * 1.3) ** 2)); // the ring closes in under the number
    return (
      <View style={{ position: 'absolute', left: 0, top: 0, width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Text allowFontScaling={false} numberOfLines={1} style={{ fontFamily: font.bold, fontSize: most, lineHeight: Math.ceil(most * 1.25), color: look.text }}>{words}</Text>
        {!!name && wideOf(name, under) < room && <Text allowFontScaling={false} numberOfLines={1} style={{ fontFamily: font.body, fontSize: under, lineHeight: Math.ceil(under * 1.3), color: look.muted }}>{name}</Text>}
      </View>
    );
  };

  if (progress) {
    const share = rows[0].value / target;
    const line = t('{value} of {target}', { value: say.value(rows[0].value), target: say.value(target) });
    return (
      <View style={{ gap: 10 }} accessible accessibilityRole="image" accessibilityLabel={`${title}. ${line} (${say.percent(share)})`}>
        <Reading text={line} longest={[line]} W={W} look={look} />
        <View style={{ width: size, height: size, alignSelf: 'center', direction: 'ltr' }}>
          <Svg width={size} height={size}>
            <Path d={piece(mid, out, inn, 0, 1)} fillRule="evenodd" fill={look.text} opacity={0.15} />
            {share > 0 && <Path d={piece(mid, out, inn, 0, Math.min(1, share))} fillRule="evenodd" fill={look.colors[0]} />}
          </Svg>
          {middle(say.percent(share))}
        </View>
      </View>
    );
  }

  const texture = (slot: number): Texture => (slot > 3 ? 1 : 0);
  let from = 0;
  const pieces = parts.map((p) => { const start = from; from += p.value / total; return { ...p, start, end: from }; });
  const gap = parts.length > 1 ? 1 / ((out + inn) / 2) / TURN : 0;
  const lines = parts.map((p) => `${p.name}: ${say.value(p.value)} (${say.percent(p.value / total)})`);
  const whole = t('Total: {amount}', { amount: say.value(total) });
  return (
    <View style={{ gap: 10 }}>
      <Reading text={lines[picked] ?? whole} longest={[whole, ...lines]} W={W} look={look} quiet />
      <Plot wide={size} tall={size} label={`${title}. ${whole}.`} reading={lines[picked] ?? whole} count={parts.length} at={picked} pick={pick} start={0} rtl={false}
        hit={(x, y) => {
          const far = Math.hypot(x - mid, y - mid);
          if (far < inn - 12 || far > out + 12) return -1;
          const turn = (Math.atan2(x - mid, mid - y) / TURN + 1) % 1;
          return Math.min(parts.length - 1, pieces.filter((p) => p.end < turn).length);
        }}>
        <Svg width={size} height={size}>
          <Fills look={look} id={id} need={parts.map((p) => ({ i: p.slot, texture: texture(p.slot) }))} />
          {pieces.map((p, i) => {
            const mean = (p.start + p.end) / 2;
            const half = Math.max((p.end - p.start) / 2 - gap, 0.0008); // the smallest part is still a line
            return <Path key={p.key} d={piece(mid, out, inn, mean - half, mean + half)} fillRule="evenodd" fill={p.slot < 0 ? look.text : fillOf(look, id, p.slot, texture(p.slot))} opacity={(p.slot < 0 ? 0.45 : 1) * (picked < 0 || picked === i ? 1 : 0.25)} />;
          })}
          {!pieces.length && <Circle cx={mid} cy={mid} r={(out + inn) / 2} fill="none" stroke={look.text} strokeWidth={28} opacity={0.15} />}
        </Svg>
        {picked < 0 ? middle(say.brief(total), t('Total')) : middle(say.percent(parts[picked].value / total))}
      </Plot>
      <View style={{ gap: 8 }}>
        {parts.map((p) => (
          <View key={p.key} accessible style={[row, { gap: 8, alignItems: 'center' }]}>
            <Swatch i={p.slot} texture={texture(p.slot)} look={look} id={`${id}k${p.slot < 0 ? '' : p.slot}`} />
            <Text style={[txt.small, text, { flex: 1, color: look.text }]}>{p.name}</Text>
            <Text style={[txt.small, { maxWidth: '65%', color: look.muted, fontVariant: ['tabular-nums'] }]}>{`${say.value(p.value)} · ${say.percent(p.value / total)}`}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
