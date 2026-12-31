import { Platform } from 'react-native';
import { locale, words } from '@/native-features/words';
import type { Where } from './csv';

export const t = words({
  pt: () => require('./words/pt.json'), ru: () => require('./words/ru.json'), ar: () => require('./words/ar.json'),
  de: () => require('./words/de.json'), fr: () => require('./words/fr.json'), es: () => require('./words/es.json'),
  he: () => require('./words/he.json'), zh: () => require('./words/zh.json'), tr: () => require('./words/tr.json'),
});

/** The app's language, and the phone's own, whose marks for numbers and dates a spreadsheet program on it goes by. */
export function where(): Where {
  const lang = locale();
  if (Platform.OS === 'web') return { lang, device: navigator.language || lang };
  try { return { lang, device: new Intl.DateTimeFormat().resolvedOptions().locale || lang }; } catch { return { lang, device: lang }; }
}
