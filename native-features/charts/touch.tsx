// charts, the part a person touches: one finger (a mouse, the arrow keys, a screen reader) picks a point, the line above says it.
import { useRef, useState, type ReactNode } from 'react';
import { PanResponder, PixelRatio, Platform, Text, View, type GestureResponderEvent } from 'react-native';
import { txt } from '@/components/ui';
import { flow } from '@/native-features/words';
import { clamp } from './points';
import type { Look } from './look';
import { t, wideOf } from './say';

/** Which of `keys` is picked, or -1. It is remembered by its day or name, so new data leaves the same one picked. */
export function usePicked(keys: string[]) {
  const [key, setKey] = useState<string | null>(null);
  return [key === null ? -1 : keys.indexOf(key), (i: number) => setKey(keys[i] ?? null)] as const;
}

type PlotProps = {
  wide: number; tall: number | undefined; label: string; reading: string; count: number; at: number; pick: (i: number) => void;
  hit: (x: number, y: number) => number; // which point is there, or -1
  start: number; // the first one the keys and a screen reader go to
  step?: number; // how many the up and down keys move by
  turn?: (n: number) => void; // to another month
  rtl: boolean; children: ReactNode;
};
/** A drawing that can be read point by point. */
export function Plot(props: PlotProps) {
  const now = useRef(props);
  now.current = props;
  const before = useRef(-1);
  const touched = useRef(0); // when a finger last left it: a browser then sends mouse moves of its own
  const hovered = useRef(false);
  // An arrow begins where the chart is read; Home and End go to the first and the last from there too.
  const go = (n: number) => { const p = now.current; p.pick(p.at < 0 && Number.isFinite(n) ? p.start : clamp(p.at + n, 0, p.count - 1)); };
  const [pan] = useState(() => {
    const point = (e: GestureResponderEvent) => now.current.hit(e.nativeEvent.locationX, e.nativeEvent.locationY);
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onShouldBlockNativeResponder: () => false, // the page still scrolls from here
      onPanResponderTerminationRequest: () => true,
      onPanResponderGrant: (e) => { before.current = now.current.at; const i = point(e); if (i >= 0) now.current.pick(i); },
      onPanResponderMove: (e, g) => { if (Math.abs(g.dx) + Math.abs(g.dy) < 4) return; const i = point(e); if (i >= 0) now.current.pick(i); },
      onPanResponderRelease: (e, g) => {
        touched.current = hovered.current ? 0 : Date.now();
        const i = point(e);
        // A tap on the picked one, or beside them all, puts it back as it was.
        if (Math.abs(g.dx) + Math.abs(g.dy) < 4 && !hovered.current && (i < 0 || i === before.current)) now.current.pick(-1);
      },
      onPanResponderTerminate: () => { touched.current = Date.now(); now.current.pick(before.current); },
    });
  });
  const web = Platform.OS !== 'web' ? null : {
    tabIndex: 0,
    onMouseMove: (e: { clientX: number; clientY: number; currentTarget: { getBoundingClientRect(): { left: number; top: number } } }) => {
      if (Date.now() - touched.current < 1000) return;
      const box = e.currentTarget.getBoundingClientRect();
      hovered.current = true;
      props.pick(props.hit(e.clientX - box.left, e.clientY - box.top));
    },
    onMouseLeave: () => { if (hovered.current) props.pick(-1); hovered.current = false; },
    onBlur: () => props.pick(-1),
    onKeyDown: (e: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; preventDefault(): void }) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const side = props.rtl ? -1 : 1;
      const up = props.step || 1;
      const by = { ArrowLeft: -side, ArrowRight: side, ArrowUp: -up, ArrowDown: up, Home: -Infinity, End: Infinity }[e.key];
      if (props.turn && (e.key === 'PageUp' || e.key === 'PageDown')) props.turn(e.key === 'PageUp' ? -1 : 1);
      else if (e.key === 'Escape') props.pick(-1);
      else if (by !== undefined) go(by);
      else return;
      e.preventDefault();
    },
  };
  const said = web ? `${props.label} ${t('Use the arrow keys to read the values')}` : props.label;
  return (
    // What is drawn is placed from the left, also on a phone that turns every screen around.
    <View style={{ width: props.wide, height: props.tall, alignSelf: 'center', direction: 'ltr' }}>
      <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants">{props.children}</View>
      <View
        {...pan.panHandlers}
        {...(web as object)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={said}
        aria-valuemin={0}
        aria-valuemax={props.count - 1}
        aria-valuenow={props.at < 0 ? props.start : props.at}
        aria-valuetext={props.reading}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => go(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
        style={[{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }, web && ({ touchAction: 'pan-y', cursor: 'default' } as object)]}
      />
    </View>
  );
}

/** The line that says the picked point, and the whole while none is. `longest` keeps room for it, so nothing below moves. */
export function Reading({ text, longest, W, look, quiet }: { text: string; longest: string[]; W: number; look: Look; quiet?: boolean }) {
  const scale = PixelRatio.getFontScale();
  const lines = W ? Math.ceil(Math.max(...longest.map((line) => wideOf(line, 14 * scale))) / W) : 1;
  return (
    <View aria-hidden={quiet} importantForAccessibility={quiet ? 'no-hide-descendants' : 'auto'} style={{ minHeight: clamp(lines, 1, 4) * 20 * scale }}>
      <Text style={[txt.small, flow().text, { color: look.muted, fontVariant: ['tabular-nums'] }]}>{text}</Text>
    </View>
  );
}
