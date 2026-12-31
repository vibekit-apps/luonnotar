import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { Badge, Button, Card, Empty, Screen, txt } from '@/components/ui';
import { Chip, Gate, Glyph, Header, Intro, LoadState, Notice, openLink, useSpace, type IconName, type Post } from '@/components/Social';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/theme';
import { FeedVideo } from '@/native-features/media/ui';

const intro = <Intro kicker="Your timeline" heading="One feed for your spaces" text="Keep posts, reels, and video links in one place." icon="layers-outline" />;
const icons: Record<string, IconName> = { YouTube: 'logo-youtube', TikTok: 'logo-tiktok', Instagram: 'logo-instagram', Discord: 'logo-discord', Roblox: 'game-controller-outline' };
export default function HomeFeed() {
  return <Gate title="Home Feed" home intro={intro}>{(session) => <Timeline session={session} />}</Gate>;
}

function Timeline({ session }: { session: number }) {
  const t = useTheme();
  const router = useRouter();
  const { space, error, refresh } = useSpace(session);
  const [filter, setFilter] = useState<'All' | 'Videos' | 'Posts'>('All');
  const [playing, setPlaying] = useState<{ id: string; src: string } | null>(null);
  const [loading, setLoading] = useState('');
  const [problem, setProblem] = useState('');
  const attempt = useRef(0);
  const isVideo = (post: Post) => !!post.videoId || ['YouTube', 'TikTok', 'Instagram'].includes(post.link?.platform || '');
  const rows = space?.posts.filter((post) => filter === 'All' || isVideo(post) === (filter === 'Videos')) || [];
  const play = async (post: Post) => {
    const n = ++attempt.current;
    setProblem('');
    setPlaying(null);
    if (playing?.id === post.id) { setLoading(''); return; }
    setLoading(post.id);
    try {
      const { src } = await api<{ src: string }>('GET', `/api/media/play?id=${encodeURIComponent(post.videoId)}`, undefined, undefined, { session });
      if (n === attempt.current) setPlaying({ id: post.id, src });
    } catch (e) { if (n === attempt.current) setProblem((e as Error).message); }
    finally { if (n === attempt.current) setLoading(''); }
  };
  return <Screen>
    <FlatList data={rows} keyExtractor={(row) => row.id} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 24 }}
      ListHeaderComponent={<>
        <Header title="Home Feed" home />{intro}
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
          {(['All', 'Videos', 'Posts'] as const).map((label) => <Chip key={label} label={label} active={label === filter} onPress={() => { setFilter(label); setPlaying(null); attempt.current++; setLoading(''); }} />)}
        </View>
        {space && !!error && <><Notice text={error} /><Button plain label="Try again" onPress={refresh} /></>}
        <Notice text={problem} />
      </>}
      ListEmptyComponent={!space ? <LoadState error={error} retry={refresh} /> : <Card><Empty title={filter === 'All' ? 'Your feed starts here' : `No ${filter.toLowerCase()} yet`} text="Write a post, upload a short video, or save a link from a space you follow." action="Create post" onAction={() => router.navigate('/create')} /></Card>}
      renderItem={({ item }) => <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 11 }}>
          <Glyph name={item.videoId ? 'play-outline' : item.link ? icons[item.link.platform] || 'link-outline' : 'document-text-outline'} />
          <View style={{ flex: 1 }}>
            <Text style={[txt.label, { color: t.text }]} numberOfLines={1}>{item.channel ? `# ${item.channel}` : item.link?.platform || 'Your post'}</Text>
            <Text style={[txt.small, { color: t.muted }]}>{new Date(item.at).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}</Text>
          </View>
          <Badge label={item.videoId ? 'Clip' : item.link ? 'Link' : 'Post'} />
        </View>
        {!!item.text && <Text selectable style={[txt.body, { color: t.text, marginBottom: 8 }]}>{item.text}</Text>}
        {!!item.videoId && <>
          {playing?.id === item.id && <FeedVideo src={playing.src} />}
          <Button plain loading={loading === item.id} label={playing?.id === item.id ? 'Close video' : 'Play video'} onPress={() => play(item)} />
        </>}
        {!!item.link && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="open-outline" size={18} color={t.accent} />
          <Button plain label={`Open on ${item.link.platform}`} onPress={() => openLink(item.link!.url, setProblem)} />
        </View>}
      </Card>}
    />
  </Screen>;
}
