// charts, its colors, and what tells two series apart without them: stripes, dots and dashes.
import Svg, { Circle, Defs, Line, Path, Pattern, Rect } from 'react-native-svg';
import { Text, View } from 'react-native';
import { txt } from '@/components/ui';
import type { Theme } from '@/lib/theme';
import { flow } from '@/native-features/words';

// Told apart by the color blind too, on a light page and on a dark one. The website's charts have the same ones.
const LIGHT = ['#2468c4', '#c8561a', '#008768', '#8a55c8'];
const DARK = ['#4a94ee', '#e06a2c', '#12a17c', '#a97fe0'];
export const DASH = [undefined, '7 4', '2 4'];

/** How bright a #rrggbb color is, 0 to 1, or null for one written another way. */
function light(color: string): number | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return null;
  const [red, green, blue] = m.slice(1).map((part) => { const v = parseInt(part, 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}
const apart = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** colors: one for each series. on: text on the first of them. paper: what a stripe is cut out to. */
export type Look = { colors: string[]; on: string; paper: string; text: string; muted: string };
/** `single` for a chart of one series: it takes the app's accent, when that can be read on the app's pages and cards. */
export function lookOf(theme: Theme, single: boolean, own: string[] = []): Look {
  const [text, card, page, accent] = [theme.text, theme.card, theme.bg, theme.accent].map(light);
  const fixed = text !== null && card !== null && text > card ? DARK : LIGHT;
  const reads = accent === null || [card, page].every((back) => back === null || apart(accent, back) >= 3);
  const colors = fixed.map((color, i) => own[i] || (i === 0 && single && reads ? theme.accent : color));
  const first = light(colors[0]);
  const on = first === null ? theme.onAccent : apart(first, 1) >= apart(first, 0) ? '#ffffff' : '#0b0b0b';
  return { colors, on, paper: theme.card, text: theme.text, muted: theme.muted };
}

export type Texture = 0 | 1 | 2; // plain, striped, dotted
export const textureOf = (i: number): Texture => (i > 1 ? 2 : i > 0 ? 1 : 0);
/** What a shape is filled with: its color, or the pattern <Fills> made of it under the same id. */
export const fillOf = (look: Look, id: string, i: number, texture: Texture) => (texture ? `url(#${id}${i % 4}${texture})` : look.colors[i % 4]);

/** The patterns one <Svg> needs. Goes first inside it. */
export function Fills({ look, id, need }: { look: Look; id: string; need: { i: number; texture: Texture }[] }) {
  const some = need.filter((n) => n.texture);
  if (!some.length) return null;
  return (
    <Defs>
      {some.map(({ i, texture }) => (
        <Pattern key={`${i}${texture}`} id={`${id}${i % 4}${texture}`} x={0} y={0} width={6} height={6} patternUnits="userSpaceOnUse">
          <Rect x={0} y={0} width={6} height={6} fill={look.colors[i % 4]} />
          {texture === 1 ? <Path d="M-1.5 1.5l3 -3M-1.5 7.5l9 -9M4.5 7.5l3 -3" stroke={look.paper} strokeWidth={1.5} /> : <Circle cx={3} cy={3} r={1.6} fill={look.paper} />}
        </Pattern>
      ))}
    </Defs>
  );
}

/** A dot, a square or a diamond: the first, the second and the third series. */
export function Marker({ i, x, y, r, look }: { i: number; x: number; y: number; r: number; look: Look }) {
  const paint = { fill: look.colors[i], stroke: look.paper, strokeWidth: 1.5 };
  if (i === 0) return <Circle cx={x} cy={y} r={r} {...paint} />;
  return <Path d={i === 1 ? `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}z` : `M${x} ${y - 1.4 * r}l${1.4 * r} ${1.4 * r}l${-1.4 * r} ${1.4 * r}l${-1.4 * r} ${-1.4 * r}z`} {...paint} />;
}

/** The small sample beside a name in the list under a chart. `i` is -1 for "Other". */
export function Swatch({ i, line, texture, look, id }: { i: number; line?: boolean; texture: Texture; look: Look; id: string }) {
  return (
    <Svg width={20} height={12}>
      {line ? <Line x1={0} x2={20} y1={6} y2={6} stroke={look.colors[i]} strokeWidth={2} strokeDasharray={DASH[i]} /> : <Fills look={look} id={id} need={[{ i, texture }]} />}
      {line ? <Marker i={i} x={10} y={6} r={3.5} look={look} />
        : <Rect x={4} y={0} width={12} height={12} rx={3} fill={i < 0 ? look.text : fillOf(look, id, i, texture)} opacity={i < 0 ? 0.45 : 1} />}
    </Svg>
  );
}

/** Under a chart of several series: which color and texture is which. */
export function Names({ names, line, look, id }: { names: string[]; line?: boolean; look: Look; id: string }) {
  if (names.length < 2) return null;
  return (
    <View style={[flow().row, { flexWrap: 'wrap', columnGap: 16, rowGap: 6 }]}>
      {names.map((name, i) => (
        <View key={i} style={[flow().row, { gap: 6, alignItems: 'center', maxWidth: '100%' }]}>
          <Swatch i={i} line={line} texture={textureOf(i)} look={look} id={`${id}k${i}`} />
          <Text style={[txt.small, flow().text, { color: look.text, flexShrink: 1 }]}>{name}</Text>
        </View>
      ))}
    </View>
  );
}
