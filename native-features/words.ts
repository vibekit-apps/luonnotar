// The words of the switches in this folder, in the app's language.
// (The switches that came before this file keep their own English table at the top of their ui.tsx.)
//
// 1. Set LANGUAGE to the language the app is in. Written already: en pt ru ar de fr es he zh tr.
// 2. Any other language, or a line you want to say otherwise, goes in OWN. A line that is missing shows in English.
// Never edit the words inside a switch's own folder.
//
// Your own screens may use it too: `locale()` for numbers and prices, `dated(day, { month: 'short', day: 'numeric' }, locale())` from
// '@/native-features/dates' for a date, `flow()` for a language that runs right to left.
import { I18nManager, Platform } from 'react-native';

export const LANGUAGE: string = 'en';

type Form = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';
type Lines = Record<string, string | Partial<Record<Form, string>>>;

const OWN: Record<string, Lines> = {
  // it: { 'Save the file': 'Salva il file', '{n} rows': { one: '{n} riga', other: '{n} righe' } },
};

const base = (code: string) => code.toLowerCase().split(/[-_]/)[0];

/** The app's language with the region the phone is set to, when the phone is in that language: 'en' on a British phone is 'en-GB'. */
export function locale(): string {
  if (/[-_]/.test(LANGUAGE)) return LANGUAGE.replace('_', '-');
  try {
    const phone = new Intl.DateTimeFormat().resolvedOptions().locale;
    if (phone && base(phone) === base(LANGUAGE)) return phone;
  } catch {}
  return LANGUAGE;
}

/** The styles that make a row and a text run the way the language does, whatever the phone is set to:
 *  `<View style={[flow().row, { gap: 8 }]}>`, `<Text style={[txt.body, flow().text, { color: t.text }]}>`. */
export function flow() {
  const rtl = ['ar', 'he', 'fa', 'ur'].includes(base(LANGUAGE));
  const web = Platform.OS === 'web';
  // A screen that already runs right to left turns every row itself; turning it again would undo that.
  const turned = web ? typeof document !== 'undefined' && getComputedStyle(document.documentElement).direction === 'rtl' : I18nManager.isRTL;
  return {
    rtl,
    row: { flexDirection: rtl === turned ? 'row' : 'row-reverse' } as const,
    // On a phone set to such a language 'left' already means the side a line starts on. In a browser it is the left.
    text: { textAlign: (web ? rtl : rtl !== turned) ? 'right' : 'left', writingDirection: rtl ? 'rtl' : 'ltr' } as const,
  };
}

// The phone's JavaScript has no Intl.PluralRules, so the ten written languages' rules are here (the same ones a browser has).
function form(n: number): Form {
  const a = Math.abs(n);
  const whole = Number.isInteger(a);
  const ten = a % 10;
  const hundred = a % 100;
  switch (base(LANGUAGE)) {
    case 'zh': return 'other';
    case 'pt': case 'fr': return a < 2 ? 'one' : 'other';
    case 'he': return a === 1 || (a > 0 && a < 1) ? 'one' : a === 2 ? 'two' : 'other';
    case 'ru':
      if (!whole) return 'other';
      if (ten === 1 && hundred !== 11) return 'one';
      return ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14) ? 'few' : 'many';
    case 'ar':
      if (a === 0) return 'zero';
      if (a === 1) return 'one';
      if (a === 2) return 'two';
      if (!whole) return 'other';
      return hundred >= 3 && hundred <= 10 ? 'few' : hundred >= 11 ? 'many' : 'other';
    case 'en': case 'de': case 'es': case 'tr': return a === 1 ? 'one' : 'other';
    default:
      try { return new Intl.PluralRules(LANGUAGE).select(n) as Form; } catch { return a === 1 ? 'one' : 'other'; }
  }
}

/** For a switch's ui.tsx. `t('Saved as {name}', { name })` and, for a counted text, `t({ one: '{n} row', other: '{n} rows' }, { n })`.
 *  The key of a line is the English text (a counted one's `other`), so a line nobody wrote shows in English. */
export function words(files: Record<string, () => unknown>) {
  let lines: Lines | null = null;
  return (text: string | { one: string; other: string }, values: Record<string, string | number> = {}): string => {
    if (!lines) lines = (files[base(LANGUAGE)]?.() as Lines) || {};
    const key = typeof text === 'string' ? text : text.other;
    const line = OWN[LANGUAGE]?.[key] ?? OWN[base(LANGUAGE)]?.[key] ?? lines[key];
    const which = typeof text === 'string' ? 'other' : form(Number(values.n));
    const english = typeof text === 'string' ? text : Number(values.n) === 1 ? text.one : text.other;
    const said = typeof line === 'string' ? line : (line?.[which] ?? line?.other ?? english);
    return said.replace(/\{(\w+)\}/g, (hole, name) => {
      const value = values[name];
      return value === undefined ? hole : typeof value === 'number' ? new Intl.NumberFormat(locale()).format(value) : value;
    });
  };
}
