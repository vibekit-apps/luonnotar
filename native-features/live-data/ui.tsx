// live-data, the app side: read an outside API through this app's own server.
// (Which APIs, and their keys: native-features/live-data/sources.js.)
//
// Import this file only when "live-data" is on in native-features/flags.json.
//
//   import { liveGet, liveRead, useLive } from '@/native-features/live-data/ui';
//   const { data, error, loading, reload } = useLive<{ rates: Record<string, number> }>('rates', { base: 'USD', symbols: 'EUR,GBP' });
//   const rates = await liveGet('rates', { base: 'USD' });   // outside a screen's drawing: in a button's onPress
//
//   useLive(source, params)    { data, at, error, loading, reload }: read when the screen opens, and again when source or params change
//   liveGet(source, params)    Promise of that API's JSON answer
//   liveRead(source, params)   the same, with { source, at, cached, data } around it
//
// `source` is a name listed in sources.js; `params` are the values that source
// allows. A failed read gives a sentence that can be shown as it is (`error`
// from the hook, the rejected Error's message from the other two). There is
// nothing to see by default: the app draws what it reads.
//
// The words below are English. Write them in the app's language, and the
// sentences server.js answers with too (they are shown as they come).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';

// Every word this file puts in front of a person.
const words = {
  // The flag is off, or sources.js has no source by that name: the server's own
  // words for either ("Not found", "Unknown source") tell a person nothing.
  missing: 'This is not available right now.',
};

type Params = Record<string, string | number | boolean | null | undefined>;
type Answer<T> = { source: string; at: string; cached: boolean; data: T };

const pathFor = (source: string, params?: Params) => {
  const query = [`source=${encodeURIComponent(String(source))}`];
  for (const [key, value] of Object.entries(params || {})) {
    if (value !== undefined && value !== null) query.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  }
  return `/api/live-data/get?${query.join('&')}`;
};

async function read<T>(path: string): Promise<Answer<T>> {
  try {
    return await api<Answer<T>>('GET', path);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) throw new ApiError(words.missing, 404);
    throw e;
  }
}

/** One source's answer with what the server knows about it: `at` is when it was
 *  read from the outside API, `cached` whether this is a kept copy. */
export function liveRead<T = unknown>(source: string, params?: Params): Promise<Answer<T>> {
  return read<T>(pathFor(source, params));
}

/** One source's JSON answer. */
export function liveGet<T = unknown>(source: string, params?: Params): Promise<T | null> {
  return liveRead<T>(source, params).then((answer) => (answer ? answer.data : null));
}

/** Read a source for a screen: `data` is null until it is in, `loading` while a
 *  read is on its way, `error` a sentence to show, `reload()` reads again (the
 *  data on screen stays up meanwhile). */
export function useLive<T = unknown>(source: string, params?: Params) {
  const path = pathFor(source, params);
  const [now, setNow] = useState<{ path: string; data: T | null; at: string; error: string; loading: boolean }>({ path, data: null, at: '', error: '', loading: true });
  const reads = useRef(0); // counts the reads, so only the newest one's answer is shown
  const asked = useRef(path); // the path this hook reads now
  const reload = useCallback(async () => {
    // A reload kept from an earlier source or params does nothing: starting its
    // read would throw away the answer the screen is waiting for now.
    if (asked.current !== path) return;
    const n = ++reads.current;
    setNow((was) => (was.path === path ? { ...was, error: '', loading: true } : { path, data: null, at: '', error: '', loading: true }));
    try {
      const answer = await read<T>(path);
      if (n === reads.current) setNow({ path, data: answer ? answer.data : null, at: answer ? answer.at : '', error: '', loading: false });
    } catch (e) {
      if (n === reads.current) setNow((was) => ({ ...was, error: (e as Error).message, loading: false }));
    }
  }, [path]);
  useEffect(() => { asked.current = path; reload(); }, [path, reload]);
  // Until this source's own read has started, the last source's answer is not given out as its own.
  const mine = now.path === path ? now : { data: null, at: '', error: '', loading: true };
  return { data: mine.data, at: mine.at, error: mine.error, loading: mine.loading, reload };
}
