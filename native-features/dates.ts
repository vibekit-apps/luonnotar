// Every date these switches write is made here, so that all of them are in one calendar: the one their days, weeks and months
// are counted in. A phone set to Persian or Saudi Arabic would name the months of another one. Digits and names stay the language's.
// No phone part in here: a test runs it as it is, and holds the switches to it.

/** `lang`: locale() from words.ts for the app's language, nothing for the phone's own. */
export const dates = (options: Intl.DateTimeFormatOptions, lang?: string) => new Intl.DateTimeFormat(lang, { calendar: 'gregory', ...options });
/** One date written out, '' for one that is none. */
export const dated = (d: Date, options: Intl.DateTimeFormatOptions, lang?: string): string => (Number.isNaN(d.getTime()) ? '' : dates(options, lang).format(d));
