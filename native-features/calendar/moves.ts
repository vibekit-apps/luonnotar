// calendar, moving: an event is drawn on its new place at once, the app is asked to save it, and it goes back when the app
// refuses. It moves again once that is answered. An app that draws another time meanwhile wins, and the answer names that one.
import { useEffect, useMemo, useRef, useState } from 'react';
import { moved, movedAs, readAll, stamp, type CalendarEvent, type MovedTo, type Placed } from './place';
import { t } from './say';

export type OnMove<E> = (event: E, to: MovedTo) => unknown;
/** Where an event stands while the app still says the time it had when it was moved (`was`). */
type Kept = { was: string; to: MovedTo };
/** What came of a move: where it was to go, and where the event is drawn by now (nowhere when the app has it no more). */
export type Answer<E extends CalendarEvent> = { failed: string; to: Placed<E>; at?: Placed<E> };

export function useMoves<E extends CalendarEvent>(events: readonly E[], onMove: OnMove<E> | undefined, tell: (answer: Answer<E>) => void) {
  const list = useMemo(() => readAll(events), [events]);
  const [, redraw] = useState(0);
  const kept = useRef(new Map<string, Kept>()).current;
  const saving = useRef(new Set<string>()).current;
  const answers = useRef<{ failed: string; to: Placed<E> }[]>([]).current;
  // The app has drawn the new time, another one, or no such event: what was kept for it is over.
  useEffect(() => {
    for (const [key, k] of kept) {
      const e = list.find((x) => x.key === key);
      if (e ? stamp(e) !== k.was : !saving.has(key)) kept.delete(key);
    }
    // Told once it is drawn, so what is said is what is there.
    for (const { failed, to } of answers.splice(0)) tell({ failed, to, at: shown.find((x) => x.key === to.key) });
  });
  const place = (e: Placed<E>) => { const k = kept.get(e.key); return k && k.was === stamp(e) ? movedAs(e, k.to) : e; };
  const shown = list.map(place);

  /** `e` is the event as it is drawn. False when it is there already, or its last move is not answered yet. */
  const move = (e: Placed<E>, day: Date, min: number): boolean => {
    const { key } = e;
    const next = moved(e, day, min);
    const app = list.find((x) => x.key === key);
    if (!next || !app || saving.has(key)) return false;
    const before = kept.get(key);
    const mine: Kept = { was: stamp(app), to: next.to };
    kept.set(key, mine);
    saving.add(key);
    redraw((n) => n + 1);
    // Asked at once, and answered later even when the app throws at once: by then the page is on the day it was moved to.
    const asked = new Promise((done) => { done(onMove?.(app.raw, next.to)); });
    (async () => {
      let failed = '';
      try {
        if ((await asked) === false) failed = t('That could not be moved. Try again.');
      } catch (err) {
        const e = err as { status?: number; message?: string } | null;
        failed = (e && e.status && e.message) || t('That could not be moved. Try again.');
      }
      saving.delete(key);
      // Back to where it was saved the last time, else to where the app has it.
      if (failed && kept.get(key) === mine) { if (before) kept.set(key, before); else kept.delete(key); }
      answers.push({ failed, to: next.as });
      redraw((n) => n + 1);
    })();
    return true;
  };
  return { shown, move, saving };
}
