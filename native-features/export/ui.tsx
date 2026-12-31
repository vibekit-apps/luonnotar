// export, the app side: a list out as a spreadsheet (CSV) or a PDF, and rows in from a spreadsheet.
// No server part: files are made and read on the phone, from data the app already has.
//
// Import this file only when "export" is on in native-features/flags.json.
//
//   import { ExportButton, ImportButton, saveCsv, savePdf } from '@/native-features/export/ui';
//   const columns = [
//     { key: 'day', label: 'Date', type: 'date', required: true },
//     { key: 'what', label: 'What', required: true },
//     { key: 'fee', label: 'Fee', type: 'number', format: { style: 'currency', currency: 'USD' } },
//   ];
//   const { session } = useAuth();
//   const [gigs, setGigs] = useState({ rows: [] as Gig[], session: -1 }); // the rows, and the session they were loaded in
//   useEffect(() => {
//     api<Gig[]>('GET', '/api/gigs', undefined, undefined, { session }).then((rows) => setGigs({ rows, session })).catch(…);
//   }, [session]);
//   <ExportButton rows={gigs.rows} session={gigs.session} columns={columns} name="gigs" title="My gigs" totals={{ what: 'Total', fee: sum }} />
//   <ImportButton title="Add from a spreadsheet" columns={columns} onRows={async (rows) => { … }} />
//   await saveCsv(gigs.rows, { name, columns, session: gigs.session });  // from your own button: call these from a tap
//   await savePdf({ title, note, columns, rows: gigs.rows, totals, name, session: gigs.session });
//
// session says whose rows these are, so that nobody saves the list of the person before them: useAuth()'s number as it was when
// they were loaded, kept with them as above, never as it is now. null: they are nobody's own (kept on this phone, or the same for
// everybody). The button waits while they are another session's, and without a session it never works.
//
// A column is a key, or { key, label, type, format, value, required, aliases, check }, the same as the web's:
//   type    'text' (default), 'number', or 'date' ('YYYY-MM-DD' text or a Date)
//   value   (row) => what to write, when it is not row[key]              (out only, and not for totals)
//   format  how the PDF shows it, Intl options: { style: 'currency', currency: 'EUR' }
//   required, aliases (other headings it matches), check (value, row, before) => 'what is wrong' or ''   (in only)
//     `before` is the rows of this file already read as good, to find a repeat in and leave as it is.
//
// ExportButton asks which of the two, then opens the share sheet (Files, Mail, Print…); on the website the spreadsheet is
// downloaded and the PDF opens the print window. It says what went wrong by itself; `label` names the button.
// saveCsv and savePdf throw an Error whose message is fit to show:
//   try { await saveCsv(rows, { name, columns, session }); } catch (e) { setError((e as Error).message); }
// They answer true once the file was downloaded or its share sheet has closed, and false when none left the app: the rows are not
// the person's who is here now, or it is not known yet who that is (`user` of useAuth() is undefined, or the server refused the
// saved sign-in and has not said yet whose it is). No phone tells whether the person sent the file or closed the sheet, so do not
// say there that it was saved or sent.
// One file at a time: while one is made or its share sheet is open, another is refused with such a message.
// A PDF holds 2000 rows with its totals (one row, or a list of them, drawn bold at the end). A totals row prints its own
// row[key] in each column, in the column's format. A PDF's text is real text.
//
// ImportButton: the person chooses a CSV file (5 MB, 5000 rows), sees what was read, and presses Add. Nothing is saved
// before that, and onRows(rows) is what saves: your own code. Throw an Error from it to show its message with the rows
// still there. All rows count as added, unless it returns { added: 3 } (it left repeats out).
// When another person signs in or out, both close with everything in them, and until the server said who is here no file can be
// chosen. An onRows that has begun runs on: give your api() calls { session } from useAuth(), and they are refused for anyone else.
//
// Its words follow LANGUAGE in native-features/words.ts. Set it to the app's language; the words you pass are yours.
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { flow } from '@/native-features/words';
import { useAuth } from '@/lib/api';
import { fileName } from './csv';
import type { Pdf } from './page';
import { Close, Said, Tap } from './parts';
import { needsSession, saveCsv, savePdf, type Whose } from './save';
import { t } from './say';

export { ImportButton } from './import';
export { saveCsv, savePdf };

type ExportProps = Pdf & Whose & { label?: string };
/** One for each sign-in: what the last person opened is gone in the same draw as they are. */
export function ExportButton(props: ExportProps) {
  const { user, session } = useAuth();
  useEffect(() => needsSession(props.session), [props.session]);
  const nobodys = props.session === null;
  return <Export key={nobodys ? 'nobody' : session} waits={!nobodys && (user === undefined || props.session !== session)} {...props} />;
}

/** `waits`: the rows are not the person's who is here, or it is not known yet who that is. */
function Export({ label, waits, ...list }: ExportProps & { waits: boolean }) {
  const [open, setOpen] = useState<boolean | null>(null); // null: never opened, so nothing takes the keyboard's place
  const [making, setMaking] = useState('');
  const [said, setSaid] = useState({ text: '', bad: false });
  const live = useRef(true);
  const busy = useRef(false); // `making` is a draw late for two quick taps
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const start = () => {
    const none = !list.rows.length;
    setSaid({ text: none ? t('There is nothing to export yet.') : '', bad: false });
    if (!none) setOpen(true);
  };
  const make = async (kind: 'csv' | 'pdf') => {
    if (busy.current || waits) return;
    busy.current = true;
    setMaking(kind);
    setSaid({ text: '', bad: false });
    const name = list.name || list.title;
    let now = { text: '', bad: false };
    let left = false; // not when somebody else signed in meanwhile: then it stays open, and is gone once this screen hears of them
    try {
      left = kind === 'csv' ? await saveCsv(list.rows, { name, columns: list.columns, session: list.session }) : await savePdf({ ...list, name });
      if (left && kind === 'csv' && Platform.OS === 'web') now.text = t('Downloading {name}', { name: fileName(name, 'csv') });
      if (!left) now = { text: t('It could not be checked that you are still signed in. Try again in a moment.'), bad: true };
    } catch (err) {
      now = { text: (err as Error).message, bad: true };
    }
    busy.current = false;
    if (!live.current) return;
    setMaking('');
    setSaid(now);
    if (left) setOpen(false);
  };

  return (
    <View style={{ gap: 8 }}>
      {!open ? <View style={flow().row}><Tap label={label || t('Save or share')} icon="share-outline" off={waits} onPress={start} open={false} focus={open === false} /></View> : (
        <View style={[flow().row, { gap: 8 }]}>
          <View style={[flow().row, { flex: 1, gap: 8, flexWrap: 'wrap' }]}>
            <Tap label={t('Spreadsheet')} busy={making === 'csv'} off={waits || making === 'pdf'} onPress={() => make('csv')} focus />
            <Tap label={t('PDF')} busy={making === 'pdf'} off={waits || making === 'csv'} onPress={() => make('pdf')} />
          </View>
          <Close label={t('Close')} onPress={() => { if (!busy.current) { setOpen(false); setSaid({ text: '', bad: false }); } }} />
        </View>
      )}
      <Said {...said} />
    </View>
  );
}
