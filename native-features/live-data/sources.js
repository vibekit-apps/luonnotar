// The outside APIs this app may read, by name. A screen asks
//   GET /api/live-data/get?source=<name>&<param>=<value>
// (useLive in native-features/live-data/ui.tsx does) and the server fetches the
// address below, so an API key never ships inside the app, and on the web
// version the browser's cross-site rules do not apply.
//
// One entry:
//   name: {
//     url: 'https://api.example.com/v1/weather?q={city}&appid={key}',
//                         // https only. {name} marks a value filled in below; never in the host.
//     params: { city: null, units: 'metric' },
//                         // what a screen may send: null = must be sent, a text = used when it is not
//     secrets: { key: 'WEATHER_API_KEY' },
//                         // filled from an environment variable, never from a request
//     header: { name: 'Authorization', env: 'WEATHER_API_KEY', prefix: 'Bearer ' },
//                         // or send the key as a request header instead
//     ttl: 600,           // seconds an answer is kept and reused (default 60)
//   },
// Only what is listed here can be fetched: a request cannot name an address.
// The API must answer JSON, in under 8 seconds and under 1 MB, at this exact
// address (a redirect is refused).
'use strict';

module.exports = {
  // Currency rates (European Central Bank, through frankfurter.dev). No key needed.
  //   /api/live-data/get?source=rates&base=USD&symbols=EUR,GBP
  rates: {
    url: 'https://api.frankfurter.dev/v1/latest?base={base}&symbols={symbols}',
    params: { base: 'EUR', symbols: 'USD,GBP,JPY' },
    ttl: 3600,
  },
};
