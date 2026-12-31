// charts, what it says: its words, and numbers, money and dates written the way the app's language does.
import { locale, words } from '@/native-features/words';
import { dates } from '../dates';
import type { Row } from './points';

export const t = words({
  pt: () => require('./words/pt.json'),
  ru: () => require('./words/ru.json'),
  ar: () => require('./words/ar.json'),
  de: () => require('./words/de.json'),
  fr: () => require('./words/fr.json'),
  es: () => require('./words/es.json'),
  he: () => require('./words/he.json'),
  zh: () => require('./words/zh.json'),
  tr: () => require('./words/tr.json'),
});

// The phone's JavaScript cannot list the currencies, so a unit in three capitals is money when it is one of these. BPM and MPH are not.
const MONEY = new Set(('AED.AFN.ALL.AMD.ANG.AOA.ARS.AUD.AWG.AZN.BAM.BBD.BDT.BGN.BHD.BIF.BMD.BND.BOB.BRL.BSD.BTN.BWP.BYN.BZD.CAD.CDF.CHF.CLP.CNY.COP.CRC.CUP.CVE.CZK.DJF.DKK.DOP.DZD.EGP.ERN.ETB.EUR.'
  + 'FJD.FKP.GBP.GEL.GHS.GIP.GMD.GNF.GTQ.GYD.HKD.HNL.HTG.HUF.IDR.ILS.INR.IQD.IRR.ISK.JMD.JOD.JPY.KES.KGS.KHR.KMF.KPW.KRW.KWD.KYD.KZT.LAK.LBP.LKR.LRD.LSL.LYD.MAD.MDL.MGA.MKD.MMK.MNT.MOP.MRU.MUR.MVR.MWK.MXN.MYR.MZN.'
  + 'NAD.NGN.NIO.NOK.NPR.NZD.OMR.PAB.PEN.PGK.PHP.PKR.PLN.PYG.QAR.RON.RSD.RUB.RWF.SAR.SBD.SCR.SDG.SEK.SGD.SHP.SLE.SOS.SRD.SSP.STN.SYP.SZL.THB.TJS.TMT.TND.TOP.TRY.TTD.TWD.TZS.UAH.UGX.USD.UYU.UZS.VED.VES.VND.VUV.WST.XAF.XCD.XOF.XPF.YER.ZAR.ZMW.ZWG').split('.'));

/** How wide a text will be, near enough and rather too much: the phone cannot be asked before it has drawn it. */
export function wideOf(text: string, size: number): number {
  let em = 0;
  for (const c of text) em += /[\s.,:;'’|!()\u200e\u200f\u061c-]/.test(c) ? 0.36 : /[ilj1rtf]/.test(c) ? 0.48 : /[MWmw%@]/.test(c) ? 1 : /[A-Z€£]/.test(c) ? 0.76 : c > '\u2e80' ? 1.04 : 0.66;
  return em * size;
}

/** Words for the numbers and dates of one chart. `whole`: every amount in it is, so money goes without its cents.
 *  Each way of writing is made once a chart: on a phone that is the slow part, not the writing. */
export function sayer(unit: string, whole: boolean) {
  const lang = locale();
  const made = new Map<string, unknown>();
  const once = <F,>(key: string, make: () => F): F => { if (!made.has(key)) made.set(key, make()); return made.get(key) as F; };
  const number = (o: Intl.NumberFormatOptions) => once(`n${JSON.stringify(o)}`, () => new Intl.NumberFormat(lang, o));
  const dated = (d: Date, o: Intl.DateTimeFormatOptions) => once(`d${JSON.stringify(o)}`, () => dates(o, lang)).format(d);

  const money = MONEY.has(unit);
  const full = number(money ? { style: 'currency', currency: unit, ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) } : { maximumFractionDigits: 2 });
  const value = (v: number) => (money || !unit ? full.format(v) : `${full.format(v)}${unit === '%' ? '' : ' '}${unit}`);
  /** A total for the middle of a ring: written out, or short when that is too long to fit. */
  const brief = (v: number) => {
    if (value(v).length <= 11) return value(v);
    if (money) return number({ style: 'currency', currency: unit, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(v);
    return number(Math.abs(v) >= 10000 ? { notation: 'compact' } : { maximumFractionDigits: 2 }).format(v);
  };
  // The figures 0 to 9 as this language writes them. A number written short has fewer of them ("10K"); a phone that cannot write
  // short leaves them all, and so does a language with no short form for it.
  const figures = once('figures', () => new Set(number({ useGrouping: false }).format(9876543210)));
  const count = (text: string) => [...text].filter((c) => figures.has(c)).length;
  /** The numbers up the side, with every digit that tells one from the next, and all written one way: short (10K) only where the
   *  language has a short form for each of them. German has one from a million. */
  const axis = (ticks: number[]) => {
    const digits = Math.max(...ticks.map((v) => v.toExponential().split('e')[0].replace(/\D/g, '').length));
    const most = Math.max(...ticks.map(Math.abs));
    const as = (notation: Intl.NumberFormatOptions['notation']) => number({ notation, maximumSignificantDigits: digits });
    const long = as('standard');
    const short = as('compact');
    const fits = digits <= 4 && most >= 10000 && ticks.every((v) => !v || count(short.format(v)) < count(long.format(v)));
    const n = most >= 1e15 || most < 1e-6 ? as('scientific') : fits ? short : long; // 2E-9, not a row of zeros
    return ticks.map((v) => (v ? n : long).format(v));
  };
  /** Close to a whole is not the whole, and a little is not nothing. */
  const percent = (f: number) => {
    const write = (v: number, places: number) => number({ style: 'percent', maximumFractionDigits: places }).format(v);
    if (f > 0 && f < 0.0005) return `<${write(0.001, 1)}`;
    return f > 0.99 && f < 1 ? write(Math.min(f, 0.999), 1) : write(f, f < 0.1 ? 1 : 0);
  };

  const timeOf = (row: Pick<Row, 'timed'>) => (row.timed ? { hour: 'numeric', minute: '2-digit', ...(row.timed === 'second' ? { second: '2-digit' } : {}) } as const : {});
  const again = (row: Pick<Row, 'nth'>) => (row.nth ? ` (${number({}).format(row.nth)})` : '');
  /** Under the chart. `one`: all of it is one day, so the time alone tells its points apart. */
  const shortName = (row: Row, years: boolean, one = false) => {
    if (!row.date) return row.name;
    if (row.by === 'month') return dated(row.date, { month: 'short', year: years ? '2-digit' : undefined });
    return dated(row.date, { ...(one && row.timed ? {} : { month: 'short', day: 'numeric' }), ...timeOf(row) }) + again(row);
  };
  const longName = (row: Pick<Row, 'date' | 'by' | 'name' | 'timed' | 'nth'>) => {
    if (!row.date) return row.name;
    if (row.by === 'month') return dated(row.date, { month: 'long', year: 'numeric' });
    const year = row.date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
    if (row.by === 'week') return t('Week of {date}', { date: dated(row.date, { month: 'short', day: 'numeric', year }) });
    return dated(row.date, { weekday: 'short', month: 'short', day: 'numeric', year, ...timeOf(row) }) + again(row);
  };
  const amount = (v: number | null) => (v === null ? t('Nothing recorded') : value(v));
  /** "Mar 3: 12 kg", or with several series "Mar 3: In 12, Out 9". */
  const sentence = (row: Row, names: string[]) => `${longName(row)}: ${names.length < 2 ? amount(row.values[0]) : names.map((n, i) => `${n} ${amount(row.values[i])}`).join(', ')}`;
  return { value, brief, axis, percent, shortName, longName, amount, sentence, dated, plain: (v: number) => number({}).format(v) };
}
export type Sayer = ReturnType<typeof sayer>;
