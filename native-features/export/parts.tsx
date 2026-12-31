import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, type ComponentRef } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View } from 'react-native';
import { gradient, tap, txt } from '@/components/ui';
import { useTheme } from '@/lib/theme';
import { flow } from '@/native-features/words';

type Tap = {
  label: string;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  look?: 'line' | 'full' | 'bare';
  busy?: boolean;
  off?: boolean;
  open?: boolean;
  /** Takes the keyboard's place when it comes in for a button that went (a browser). */
  focus?: boolean;
};
export function Tap({ label, onPress, icon, look = 'line', busy, off, open, focus }: Tap) {
  const c = useTheme();
  const at = useRef<ComponentRef<typeof Pressable>>(null);
  useEffect(() => { if (focus && Platform.OS === 'web') at.current?.focus?.(); }, [focus]);
  const color = look === 'full' ? c.onAccent : look === 'bare' ? c.accent : c.text;
  return (
    <Pressable
      ref={at}
      onPress={() => { if (!busy && !off) { tap(); onPress(); } }}
      disabled={!!off}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: !!busy, disabled: !!off, ...(open !== undefined && { expanded: open }) }}
      style={({ pressed }) => [
        flow().row,
        { minHeight: 50, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 12, gap: 8, alignItems: 'center', justifyContent: 'center', flexGrow: 1, flexShrink: 1, opacity: off ? 0.4 : pressed ? 0.7 : 1 },
        look === 'full' ? gradient(c) : look === 'line' && { backgroundColor: c.card, borderWidth: 1, borderColor: c.border },
      ]}
    >
      {busy ? <ActivityIndicator color={color} /> : !!icon && <Ionicons name={icon} size={20} color={look === 'line' ? c.accent : color} />}
      <Text style={[txt.label, { color, textAlign: 'center', flexShrink: 1 }]}>{label}</Text>
    </Pressable>
  );
}

export function Close({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Ionicons name="close" size={24} color={c.muted} />
    </Pressable>
  );
}

/** What just happened, under a button. A screen reader says it. */
export function Said({ text, bad }: { text: string; bad?: boolean }) {
  const c = useTheme();
  return (
    <View accessibilityLiveRegion="polite">
      {!!text && <Text style={[txt.small, flow().text, { color: bad ? c.danger : c.muted }]}>{text}</Text>}
    </View>
  );
}
