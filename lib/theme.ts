// The app's colors, light and dark, and which of the two it wears. Screens never
// hard-code a color: they call useTheme() (or use components/ui.tsx, which does).
// These values are a sample. The palette that fits the idea, or the hex values
// the user gave, goes in here and nowhere else: accent and accent2 are the two
// ends of the gradient on the hero and the main button; onAccent text must read
// at 4.5:1 or better on both ends (WCAG AA).
import { useColorScheme } from 'react-native';

// 'auto' follows the phone's own light or dark setting. Set 'light' or 'dark'
// when the idea, or the user, calls for one look on every phone.
export const LOOK: 'auto' | 'light' | 'dark' = 'auto';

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
  bg: '#0b0b0d',
  card: '#151518',
  raise: '#1f1f24',
  text: '#f6f5f2',
  muted: '#9d9ca6',
  border: '#29292f',
  accent: '#ff7a59',
  accent2: '#ffbd6b',
  onAccent: '#190d08',
  info: '#7aa7ff',
  ok: '#3ecf8e',
  danger: '#ff6b6b',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  const phone = useColorScheme();
  return (LOOK === 'auto' ? phone : LOOK) === 'dark' ? dark : light;
}
