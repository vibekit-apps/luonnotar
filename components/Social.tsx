import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { Button, Card, Empty, Screen, Skeleton, txt } from '@/components/ui';
import { api, useAuth } from '@/lib/api';
import { useTheme } from '@/lib/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export type SavedLink = { id: string; name: string; url: string };
export type Channel = { id: string; name: string };
export type Post = { id: string; text: string; videoId: string; link: { url: string; platform: string } | null; channel: string; at: string };
export type Space = { posts: Post[]; roblox: SavedLink[]; discord: SavedLink[]; channels: Channel[] };
export const social = <T,>(session: number, method: 'GET' | 'POST' | 'DELETE', path = '', body?: unknown) => api<T>(method, `/api/social${path}`, body, undefined, { session });
export const openLink = (url: string, error: (text: string) => void) => { Linking.openURL(url).catch(() => error('Could not open that link.')); };

export function useSpace(session: number) {
  const [space, setSpace] = useState<Space | null>(null);
  const [error, setError] = useState('');
  const request = useRef(0);
  const refresh = useCallback(() => {
    const id = ++request.current;
    setError('');
    social<Space>(session, 'GET').then((data) => { if (request.current === id) setSpace(data); }, (e: Error) => { if (request.current === id) setError(e.message); });
  }, [session]);
  useFocusEffect(useCallback(() => { refresh(); return () => { request.current++; }; }, [refresh]));
  const update = (patch: Partial<Space>) => { request.current++; setSpace((prev) => prev ? { ...prev, ...patch } : prev); };
  return { space, error, refresh, update };
}

export function Glyph({ name, size = 21 }: { name: IconName; size?: number }) {
  const t = useTheme();
  return <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: t.raise, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={name} color={t.accent} size={size} /></View>;
}

export function Chip({ label, active, onPress, icon }: { label: string; active?: boolean; onPress: () => void; icon?: IconName }) {
  const t = useTheme();
  const color = active ? t.onAccent : t.text;
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: !!active }} onPress={onPress} style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: active ? t.accent : t.border, backgroundColor: active ? t.accent : t.card, flexDirection: 'row', alignItems: 'center', gap: 7, opacity: pressed ? 0.7 : 1 })}>
    {!!icon && <Ionicons name={icon} color={color} size={16} />}<Text style={[txt.small, { color }]}>{label}</Text>
  </Pressable>;
}

export function Header({ title, home }: { title: string; home?: boolean }) {
  const t = useTheme();
  const router = useRouter();
  return <View style={{ marginTop: 10, marginBottom: 19, gap: 14 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        {home ? <Glyph name="planet-outline" /> : <Pressable accessibilityLabel="Back" accessibilityRole="button" onPress={() => router.canGoBack() ? router.back() : router.navigate('/')}><Glyph name="arrow-back" /></Pressable>}
        <Text style={[txt.label, { color: t.text }]}>Luonnotar</Text>
      </View>
      <Pressable accessibilityLabel="Account" accessibilityRole="button" onPress={() => router.push('/account')}><Glyph name="person-circle-outline" size={23} /></Pressable>
    </View>
    <Text accessibilityRole="header" style={[txt.title, { color: t.text }]}>{title}</Text>
  </View>;
}

export function Intro({ icon, heading, text, kicker }: { icon: IconName; heading: string; text: string; kicker: string }) {
  const t = useTheme();
  return <Card>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 5 }}>
      <View style={{ flex: 1, gap: 5 }}>
        <Text style={[txt.eyebrow, { color: t.accent }]}>{kicker}</Text>
        <Text style={[txt.head, { color: t.text }]}>{heading}</Text>
        <Text style={[txt.small, { color: t.muted }]}>{text}</Text>
      </View>
      <Glyph name={icon} size={24} />
    </View>
  </Card>;
}

export function Notice({ text, good }: { text: string; good?: boolean }) {
  const t = useTheme();
  return !text ? null : <Text accessibilityLiveRegion="polite" style={[txt.small, { color: good ? t.ok : t.danger, paddingVertical: 8 }]}>{text}</Text>;
}

export function LoadState({ error, retry }: { error: string; retry: () => void }) {
  return error ? <Empty title="Could not load your space" text={error} action="Try again" onAction={retry} /> : <Skeleton rows={3} />;
}

export function Gate({ title, children, home, intro }: { title: string; children: (session: number) => ReactNode; home?: boolean; intro?: ReactNode }) {
  const { user, session } = useAuth();
  const router = useRouter();
  if (user) return <View key={`${session}-${user.id}`} style={{ flex: 1 }}>{children(session)}</View>;
  return <Screen scroll>
    <Header title={title} home={home} />
    {intro}
    {user === undefined ? <Skeleton rows={2} /> : <Card>
      <Empty title="Your space is private" text="Sign in or create an account to keep your feed, channels, and links together." />
      <Button label="Sign in" onPress={() => router.push('/login')} />
    </Card>}
  </Screen>;
}
