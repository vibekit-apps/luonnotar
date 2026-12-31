// A list out of the app. On a phone the file is made in the app's cache and handed to the share sheet; on the website a
// spreadsheet is downloaded and a PDF is a page of its own that opens the print window.
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { flow } from '@/native-features/words';
import { sessionHolds } from '@/lib/api';
import { columnsOf, csvText, fileName, type Columns, type Row } from './csv';
import { MAX_PDF, pdfPage, type Pdf } from './page';
import { t, where } from './say';

/** An Error whose message is fit to show. */
class Told extends Error {}

export type Whose = {
  /** The session (useAuth()) the rows were loaded in, kept with them. null: they are nobody's own. */
  session: number | null;
};
/** Said to who is building the app, for whom nothing would tell why no file comes. */
export const needsSession = (session: number | null | undefined) => {
  if (session === undefined) console.error('export: no file without `session`. Give the useAuth() session the rows were loaded in, or null when they are nobody\'s own.');
};
let working = false;
/** One file at a time, until its share sheet is closed: a second one is refused in words, or it would look saved. Nothing leaves
 *  the app for another person than the one whose rows they are, and nothing at all when that was not said. */
async function once({ session }: Whose, work: (same: () => Promise<boolean>) => Promise<boolean>, failed: () => string): Promise<boolean> {
  needsSession(session);
  if (working) throw new Told(t('Another file is still being saved. Finish that one, then try again.'));
  working = true;
  try {
    return await work(async () => session === null || (session !== undefined && (await sessionHolds(session))));
  } catch (err) {
    throw err instanceof Told ? err : new Told(failed());
  } finally {
    working = false;
  }
}

/** A new folder in our own one in the cache, which is emptied first: what an earlier export left is not kept. A new one each time,
 *  as an Android app that was given a file may read that address for as long as it runs, whatever is there by then. */
function folder(): Directory {
  const ours = new Directory(Paths.cache, 'vk-export');
  if (ours.exists) ours.delete();
  const dir = new Directory(ours, `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
  dir.create({ intermediates: true });
  return dir;
}

/** A file that was not handed over does not stay on the phone. On an iPhone none does: an app it was sent to is done with it
 *  when the sheet closes. An Android one may still read it then, so there it goes with the next export. */
async function kept(file: File, work: () => Promise<boolean>): Promise<boolean> {
  let went = false;
  try {
    went = await work();
    return went;
  } finally {
    if (!went || Platform.OS === 'ios') try { file.delete(); } catch { /* there is none */ }
  }
}
async function share(file: File, name: string, same: () => Promise<boolean>, kind: { mimeType: string; UTI: string }): Promise<boolean> {
  if (!(await same())) return false;
  try {
    await Sharing.shareAsync(file.uri, { ...kind, dialogTitle: name });
    return true;
  } catch {
    throw new Told(t('Sharing could not be opened. Try again.'));
  }
}
const canShare = async () => {
  if (!(await Sharing.isAvailableAsync())) throw new Told(t('Files cannot be shared from this phone.'));
};
/** A preview in a closed frame lets no file out and opens no print window. */
const canSave = () => {
  if (window.origin === 'null') throw new Told(t('This preview cannot save files. Open the app in its own tab and try again.'));
};

export type CsvOptions = Whose & { name?: string; columns?: Columns };
/** True once the file was offered: downloaded, or the share sheet has been and gone (no phone tells whether the person sent it or
 *  closed it). False when none left the app because it is somebody else's now. savePdf too. */
export function saveCsv(rows: Row[], o: CsvOptions): Promise<boolean> {
  return once(o, async (same) => {
    const text = csvText(rows, o.columns, where().device);
    if (!text) throw new Told(t('There is nothing to export yet.'));
    const name = fileName(o.name, 'csv');
    if (Platform.OS === 'web') {
      canSave();
      if (!(await same())) return false;
      const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return true;
    }
    await canShare();
    if (!(await same())) return false; // before it is on the phone, and once more before it leaves
    const file = new File(folder(), name);
    return kept(file, async () => {
      await file.write(text);
      return share(file, name, same, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' });
    });
  }, () => t('The file could not be saved. Make some space on this device, then try again.'));
}

let frame: HTMLIFrameElement | null = null;
const clear = () => { frame?.remove(); frame = null; };
/** Printed from a frame of its own, so nothing else on the screen is printed or moves. */
function print(html: string, same: () => Promise<boolean>): Promise<boolean> {
  clear();
  return new Promise((done, failed) => {
    const page = document.createElement('iframe');
    frame = page;
    page.setAttribute('aria-hidden', 'true');
    page.tabIndex = -1;
    Object.assign(page.style, { position: 'fixed', bottom: '0', left: '0', width: '0', height: '0', border: '0' });
    page.onerror = failed;
    page.onload = async () => {
      try {
        if (!(await same())) { if (frame === page) clear(); done(false); return; } // somebody else while it loaded
        const its = page.contentWindow as Window;
        its.addEventListener('afterprint', () => setTimeout(() => { if (frame === page) clear(); }));
        its.focus();
        its.print();
        done(true);
      } catch (err) { failed(err); }
    };
    page.srcdoc = html;
    document.body.appendChild(page);
  });
}

export function savePdf(o: Pdf & Whose): Promise<boolean> {
  return once(o, async (same) => {
    if (!columnsOf(o.columns, o.rows).length) throw new Told(t('There is nothing to export yet.'));
    const { lang } = where();
    if (o.rows.length + ([] as Row[]).concat(o.totals || []).length > MAX_PDF) {
      throw new Told(t('A PDF holds up to {most} rows. Use the spreadsheet for a longer list.', { most: new Intl.NumberFormat(lang).format(MAX_PDF) }));
    }
    const name = fileName(o.name || o.title, 'pdf');
    const web = Platform.OS === 'web';
    const ios = Platform.OS === 'ios'; // it takes the margins as a setting, and would add those of the page to them
    const { html, width, height, margin } = pdfPage(o, name.slice(0, -4), lang, flow().rtl, { size: web, margins: !ios });
    if (web) {
      canSave();
      return (await same()) && print(html, same);
    }
    await canShare();
    if (!(await same())) return false;
    const made = new File((await Print.printToFileAsync({ html, width, height, ...(ios && { margins: { top: margin, right: margin, bottom: margin, left: margin } }) })).uri);
    return kept(made, async () => {
      await made.move(new File(folder(), name)); // the name a person sees; `made` is where it went from here on
      return share(made, name, same, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    });
  }, () => t('The PDF could not be made. Try again, or use the spreadsheet.'));
}
