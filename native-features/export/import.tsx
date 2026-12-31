import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { tap, txt } from '@/components/ui';
import { sessionHolds, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { flow } from '@/native-features/words';
import { MAX_BYTES, MAX_IN, asIs, columnsOf, openSheet, readRows, shown, type Col, type Columns, type Problem, type Row, type Sheet, type Why } from './csv';
import { Close, Said, Tap } from './parts';
import { t, where } from './say';

type ImportProps = {
  columns: Columns;
  /** Saves the rows: the app's own code. */
  onRows: (rows: any[]) => unknown;
  title?: string;
};
/** One for each sign-in, so a file is added by the person who chose it or by nobody. */
export function ImportButton(props: ImportProps) {
  const { user, session } = useAuth();
  return <Import key={session} session={session} waits={user === undefined} {...props} />;
}

const FIRST = 5;  // rows shown before they are added
const MOST = 20;  // problem rows listed
const TYPES = ['.csv', '.tsv', '.txt', 'text/csv', 'text/tab-separated-values', 'text/plain', 'application/vnd.ms-excel'];

function fileProblem(problem: Problem): string {
  switch (problem) {
    case 'excel': return t('This is an Excel or Numbers file. Save or export it as CSV, then choose that file.');
    case 'tooBig': return t('This file is too big. The most is 5 MB.');
    case 'tooMany': return t('This file has more than {most} rows. Split it into smaller files.', { most: new Intl.NumberFormat(where().lang).format(MAX_IN) });
    case 'tooWide': return t('This file has too many columns. Keep only the ones you need, then choose it again.');
    case 'noRows': return t('There are no rows under the headings.');
    default: return t('This file could not be read. Choose a CSV file.');
  }
}
function rowProblem(why: Why): string {
  if ('says' in why) return why.says;
  if (why.wrong === 'long') return t('It has more values than headings');
  if (why.wrong === 'empty') return t('{column} is empty', why);
  return why.wrong === 'notNumber' ? t('{column} is not a number', why) : t('{column} is not a date', why);
}

type Opened = { sheet: Sheet; cols: Col[]; at: number[]; unsure: number[]; good: Row[]; bad: Why[]; missing: string[] };
/** A column with no heading goes by its number. */
const headed = (called: string, j: number) => (called || `#${j + 1}`).slice(0, 200);
const read = (sheet: Sheet, cols: Col[], at: number[], unsure: number[]): Opened => ({ sheet, cols, at, unsure, ...readRows(sheet, cols, at, where().device) });

/** `waits`: it is not known yet who is here, so nor whose file it would be. The server always says. */
function Import({ columns, onRows, title, session, waits }: ImportProps & { session: number; waits: boolean }) {
  const name = title || t('Add from a spreadsheet');
  const [reading, setReading] = useState(false);
  const [said, setSaid] = useState({ text: '', bad: false });
  const [opened, setOpened] = useState<Opened | null>(null);
  const live = useRef(true);
  const busy = useRef(false);
  const turn = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const lock = (on: boolean) => { busy.current = on; if (live.current) setReading(on); };
  const choose = async () => {
    if (busy.current || waits) return;
    const web = Platform.OS === 'web';
    const mine = ++turn.current;
    const now = () => live.current && mine === turn.current;
    setSaid({ text: '', bad: false });
    // A browser may never tell that its window was closed with nothing chosen: there the button waits from the choice on.
    if (!web) lock(true);
    let uri = '';
    let text = '';
    try {
      const got = await DocumentPicker.getDocumentAsync({ type: web ? TYPES : '*/*', copyToCacheDirectory: true, multiple: false, base64: false });
      const asset = got.canceled ? null : got.assets[0];
      if (!asset) return;
      uri = asset.uri;
      if (!now()) return;
      lock(true);
      // iOS drops a page that is opened while the picker is still sliding away.
      const away = new Promise<void>((done) => { if (Platform.OS === 'ios') setTimeout(done, 600); else done(); });
      const cols = columnsOf(columns);
      let sheet: Sheet | { problem: Problem } = { problem: 'tooBig' };
      if (!(Number(asset.size) > MAX_BYTES)) {
        const bytes = asset.file ? new Uint8Array(await asset.file.arrayBuffer()) : await new File(uri).bytes();
        sheet = openSheet(asset.name || '', bytes, cols, where());
      }
      await away;
      if (!now()) return;
      if ('problem' in sheet) text = fileProblem(sheet.problem);
      else setOpened(read(sheet, cols, sheet.at, sheet.unsure));
    } catch {
      text = t('The file could not be opened. Try again.');
    } finally {
      if (uri) try { if (web) URL.revokeObjectURL(uri); else new File(uri).delete(); } catch { /* the phone clears its cache itself */ }
      if (now()) {
        lock(false);
        if (text) setSaid({ text, bad: true });
      }
    }
  };
  const close = (added?: number) => {
    setOpened(null);
    if (added !== undefined) setSaid({ text: t({ one: '{n} row added.', other: '{n} rows added.' }, { n: added }), bad: false });
  };

  return (
    <View style={{ gap: 8 }}>
      <View style={flow().row}><Tap label={name} icon="document-attach-outline" busy={reading} off={waits} onPress={choose} /></View>
      <Said text={said.text || t('Takes a CSV file. Excel, Numbers and Google Sheets can save one.')} bad={said.bad} />
      {!!opened && <Check name={name} opened={opened} setOpened={setOpened} onRows={onRows} close={close} session={session} />}
    </View>
  );
}

/** What was read, before anything is saved. */
function Check({ name, opened, setOpened, onRows, close, session }: { name: string; session: number; opened: Opened; setOpened: (o: Opened) => void; onRows: ImportProps['onRows']; close: (added?: number) => void }) {
  const c = useTheme();
  const edge = useSafeAreaInsets();
  const { sheet, cols, at, unsure, good, bad, missing } = opened;
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [list, setList] = useState(missing.length > 0 || unsure.length > 0);
  const [picking, setPicking] = useState(-1);
  const live = useRef(true);
  const busy = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const leave = () => { if (!busy.current) close(); };
  const pick = (i: number, heading: number) => {
    if (busy.current) return;
    tap();
    setPicking(-1);
    setError('');
    setOpened(read(sheet, cols, at.map((x, j) => (j === i ? heading : x)), unsure.filter((x) => x !== i)));
  };
  const add = async () => {
    if (busy.current || !good.length) return;
    busy.current = true;
    setAdding(true);
    setError('');
    let wrong = '';
    let added = good.length;
    try {
      // Somebody else signed in, in another tab, and this screen has not heard: it closes once it does. Or the server refused the
      // saved sign-in, and has not said yet whose it is.
      if (!(await sessionHolds(session))) throw new Error(t('It could not be checked that you are still signed in. Try again in a moment.'));
      const did = (await onRows(good)) as { added?: unknown } | undefined;
      // The app may say how many it added (it left repeats out). Anything but a whole number is no answer: all of them.
      if (did && Number.isInteger(did.added) && (did.added as number) >= 0) added = did.added as number;
    } catch (err) {
      wrong = (err as Error)?.message || t('That did not work. Check what was added, then try again.');
    }
    busy.current = false;
    if (!live.current) return;
    if (!wrong) { tap('success'); close(added); return; }
    setAdding(false);
    setError(wrong);
  };

  const text = (style: object, color: string) => [style, flow().text, { color }];
  const card = { backgroundColor: c.card, borderColor: c.border, borderWidth: 1, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 8 };
  const middle = { width: '100%', maxWidth: 600, alignSelf: 'center' } as const;
  const { lang } = where();
  return (
    <Modal visible animationType="slide" onRequestClose={leave}>
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: edge.top }}>
        <View style={[middle, flow().row, { alignItems: 'center', paddingHorizontal: 20, paddingVertical: 8, gap: 8 }]}>
          <Text accessibilityRole="header" style={[text(txt.head, c.text), { flex: 1 }]}>{name}</Text>
          <Close label={t('Close')} onPress={leave} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[middle, { paddingHorizontal: 20, paddingBottom: 24, gap: 16 }]}>
          <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
            {!missing.length && <Text style={text(txt.title, c.text)}>{t({ one: '{n} row ready to add', other: '{n} rows ready to add' }, { n: good.length })}</Text>}
            {bad.length > 0 && <Text style={text(txt.body, c.danger)}>{t({ one: '{n} row cannot be added', other: '{n} rows cannot be added' }, { n: bad.length })}</Text>}
            {missing.map((column) => <Text key={column} style={text(txt.body, c.danger)}>{t('Choose which column of the file is {column}.', { column })}</Text>)}
            {unsure.map((i) => <Text key={i} style={text(txt.body, c.muted)}>{t('More than one column could be {column}. Check that the right one is chosen.', { column: cols[i].label })}</Text>)}
          </View>

          <View style={card}>
            <Pressable onPress={() => setList(!list)} accessibilityRole="button" accessibilityState={{ expanded: list }} style={[flow().row, { minHeight: 48, alignItems: 'center', gap: 8 }]}>
              <Text style={[text(txt.label, c.text), { flex: 1 }]}>{t('Columns in the file')}</Text>
              <Ionicons name={list ? 'chevron-up' : 'chevron-down'} size={20} color={c.muted} />
            </Pressable>
            {list && cols.map((col, i) => (
              <View key={col.key} style={{ borderTopWidth: 1, borderTopColor: c.border }}>
                <Pressable onPress={() => setPicking(picking === i ? -1 : i)} accessibilityRole="button" accessibilityState={{ expanded: picking === i }} style={[flow().row, { minHeight: 48, paddingVertical: 8, alignItems: 'center', gap: 8 }]}>
                  <Text style={[text(txt.body, c.text), { flex: 1 }]}>{col.label}</Text>
                  <Text style={[txt.body, { flexShrink: 1, color: at[i] < 0 && missing.includes(col.label) ? c.danger : c.muted }]}>
                    {at[i] >= 0 ? headed(sheet.called[at[i]], at[i]) : missing.includes(col.label) ? t('Choose') : t('Left out')}
                  </Text>
                  <Ionicons name={picking === i ? 'chevron-up' : 'chevron-down'} size={16} color={c.muted} />
                </Pressable>
                {picking === i && (
                  <View accessibilityRole="radiogroup" style={{ paddingBottom: 8 }}>
                    {[...sheet.called.map((h, j) => ({ called: headed(h, j), j })), { called: t('Leave out'), j: -1 }].map(({ called, j }) => (
                      <Pressable key={j} onPress={() => pick(i, j)} accessibilityRole="radio" accessibilityLabel={called} accessibilityState={{ checked: at[i] === j }} style={[flow().row, { minHeight: 44, alignItems: 'center', gap: 10, paddingHorizontal: 8 }]}>
                        <Ionicons name={at[i] === j ? 'radio-button-on' : 'radio-button-off'} size={20} color={at[i] === j ? c.accent : c.muted} />
                        <Text style={[text(txt.body, j < 0 ? c.muted : c.text), { flex: 1 }]}>{called}</Text>
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
            ))}
          </View>

          {bad.length > 0 && (
            <View style={[card, { gap: 4, paddingVertical: 12 }]}>
              {bad.slice(0, MOST).map((why) => <Text key={why.row} style={text(txt.small, c.text)}>{t('Row {row}: {why}', { row: why.row, why: rowProblem(why) })}</Text>)}
              {bad.length > MOST && <Text style={text(txt.small, c.muted)}>{t({ one: '{n} more row with a problem', other: '{n} more rows with problems' }, { n: bad.length - MOST })}</Text>}
            </View>
          )}

          {good.slice(0, FIRST).map((row, r) => (
            <View key={r} style={[card, { paddingVertical: 12, gap: 4 }]}>
              {cols.map((col, i) => (at[i] < 0 ? null : (
                <View key={col.key} style={[flow().row, { gap: 12 }]}>
                  <Text numberOfLines={1} style={[text(txt.small, c.muted), { flex: 2 }]}>{col.label}</Text>
                  <Text numberOfLines={3} style={[text(txt.small, c.text), { flex: 3 }]}>{shown(col, asIs(col, row), lang).slice(0, 200)}</Text>
                </View>
              )))}
            </View>
          ))}
          {good.length > FIRST && <Text style={text(txt.small, c.muted)}>{t({ one: 'And {n} more row', other: 'And {n} more rows' }, { n: good.length - FIRST })}</Text>}
        </ScrollView>
        <View style={{ borderTopWidth: 1, borderTopColor: c.border, backgroundColor: c.card, paddingBottom: edge.bottom }}>
          <View style={[middle, { paddingHorizontal: 20, paddingVertical: 12, gap: 8 }]}>
            <Said text={error} bad />
            <View style={[flow().row, { gap: 8, flexWrap: 'wrap-reverse' }]}>
              <Tap label={t('Cancel')} look="bare" off={adding} onPress={leave} />
              <Tap label={t({ one: 'Add {n} row', other: 'Add {n} rows' }, { n: good.length })} look="full" busy={adding} off={!good.length} onPress={add} />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}
