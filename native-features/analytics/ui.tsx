// analytics, the app side: counts visits, and shows the owner a small chart.
// (What is counted and kept: native-features/analytics/server.js. Nothing is
// kept on the device.)
//
// Import this file only when "analytics" is on in native-features/flags.json.
//
//   import { VisitsChart, hit, useVisits } from '@/native-features/analytics/ui';
//   useVisits();        // once, in app/_layout.tsx's RootLayout: counts each screen as it opens
//   hit('checkout');    // count a visit the app names itself
//   <VisitsChart />     // the owner's chart, on any screen; draws nothing for anyone else
//
// A screen is counted under its path ("/", "/account"). The owner signs in on
// the web version only, so the chart shows there and nowhere else. A count is
// never worth an error on screen: a hit that fails is dropped.
//
// The words below are English. Write them in the app's language.
import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { Card, font, txt } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { useTheme } from '@/lib/theme';

// Every word this file puts in front of a person. {n} is filled in.
const words = {
  title: 'Visits',
  range: 'The last {n} days. Counted without cookies.',
  visits: 'Visits',
  visitors: 'Visitors',
  bars: 'Visits a day, most {n}',
  today: 'Today',
};

type Summary = {
  days: { day: string; visits: number; visitors: number }[];
  totals: { visits: number; visitors: number };
  top: { screen: string; visits: number }[];
  today: string;
};

let off = false; // the server said the flag is off (404): nothing more is sent

/** Count one visit to a screen. Resolves to true when it was counted; never rejects. */
export function hit(screen: string): Promise<boolean> {
  if (off) return Promise.resolve(false);
  return api('POST', '/api/analytics/hit', { screen: String(screen || '/').slice(0, 60) }).then(() => true, (e) => {
    if (e instanceof ApiError && e.status === 404) off = true;
    return false;
  });
}

/** Counts each screen as it opens. Goes once, in app/_layout.tsx's RootLayout. */
export function useVisits() {
  const path = usePathname();
  useEffect(() => { hit(path); }, [path]);
}

// Is this the app's owner? Only the web version can hold the owner's sign-in
// (server.js), so only there is it asked, once.
let ownerAsked: Promise<boolean> | null = null;
const isOwner = () => ownerAsked || (ownerAsked = Platform.OS === 'web'
  ? api<{ owner?: boolean }>('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false)
  : Promise.resolve(false));

function Total({ label, value }: { label: string; value: number }) {
  const t = useTheme();
  return (
    <View>
      <Text style={{ fontFamily: font.bold, fontSize: 28, lineHeight: 32, color: t.text }}>{value}</Text>
      <Text style={[txt.small, { color: t.muted }]}>{label}</Text>
    </View>
  );
}

/** The owner's chart: visits and visitors for the last `days` days, a bar a day,
 *  and the screens opened most. Draws nothing for anyone but the owner. */
export function VisitsChart({ days = 14 }: { days?: number }) {
  const t = useTheme();
  const [data, setData] = useState<Summary | null>(null);
  useEffect(() => {
    let here = true;
    // Not the owner, the flag off or a read that failed: all the same, no chart.
    isOwner()
      .then((yes) => (yes ? api<Summary>('GET', `/api/analytics/summary?days=${Math.floor(days) || 14}`) : null))
      .then((next) => { if (here) setData(next); }, () => { if (here) setData(null); });
    return () => { here = false; };
  }, [days]);
  if (!data) return null;
  const list = Array.isArray(data.days) ? data.days : [];
  const totals = data.totals || { visits: 0, visitors: 0 };
  const top = Array.isArray(data.top) ? data.top : [];
  const most = Math.max(1, ...list.map((d) => d.visits || 0));
  return (
    <Card>
      <Text accessibilityRole="header" style={[txt.head, { color: t.text }]}>{words.title}</Text>
      <Text style={[txt.small, { color: t.muted, marginTop: 2 }]}>{words.range.replace('{n}', String(list.length))}</Text>
      <View style={{ flexDirection: 'row', gap: 24, marginVertical: 12 }}>
        <Total label={words.visits} value={totals.visits || 0} />
        <Total label={words.visitors} value={totals.visitors || 0} />
      </View>
      <View accessible accessibilityRole="image" accessibilityLabel={words.bars.replace('{n}', String(most))} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, height: 72 }}>
        {list.map((d) => (
          <View key={d.day} style={{ flex: 1, minHeight: 2, height: `${Math.round(((d.visits || 0) / most) * 100)}%`, borderRadius: 3, backgroundColor: t.accent, opacity: 0.85 }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, marginBottom: top.length ? 12 : 0 }}>
        <Text style={[txt.small, { color: t.muted }]}>{list.length ? list[0].day : ''}</Text>
        <Text style={[txt.small, { color: t.muted }]}>{words.today}</Text>
      </View>
      {top.map((row) => (
        <View key={row.screen} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 }}>
          <Text numberOfLines={1} style={[txt.small, { flex: 1, fontFamily: font.semi, color: t.text }]}>{row.screen}</Text>
          <Text style={[txt.small, { color: t.muted }]}>{row.visits}</Text>
        </View>
      ))}
    </Card>
  );
}
