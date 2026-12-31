// The app's colors, light and dark, and which of the two it wears. Screens never
// hard-code a color: they call useTheme() (or use components/ui.tsx, which does).
// These values are a sample. The palette that fits the idea, or the hex values
// the user gave, goes in here and nowhere else: accent and accent2 are the two
// ends of the gradient on the hero and the main button; onAccent text must read
// at 4.5:1 or better on both ends (WCAG AA).
import { useColorScheme } from 'react-native';

// 'auto' follows the phone's own light or dark setting. Set 'light' or 'dark'
// when the idea, or the user, calls for one look on every phone.
export const LOOK = 'dark' as 'auto' | 'light' | 'dark';

export const light = {
  bg: '#f6f5f1',
  card: '#ffffff',
  raise: '#f0eee9', // a tile or a pressed row, one step above card
  text: '#17171a',
  muted: '#62616b',
  border: '#e2e0d9',
  accent: '#7c2d12',
  accent2: '#b45309',
  onAccent: '#ffffff',
  info: '#2f5fd0',
  ok: '#146c36',
  danger: '#b3261e',
};

export const dark: typeof light = {
  bg: '#0f172a',
  card: '#162238',
  raise: '#1c2d46',
  text: '#e2e8f0',
  muted: '#a5b7ce',
  border: '#2d415d',
  accent: '#38bdf8',
  accent2: '#7dd3fc',
  onAccent: '#0f172a',
  info: '#7dd3fc',
  ok: '#6ee7b7',
  danger: '#fda4af',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  const phone = useColorScheme();
  return (LOOK === 'auto' ? phone : LOOK) === 'dark' ? dark : light;
}
