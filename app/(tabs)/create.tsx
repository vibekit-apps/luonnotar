import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Field, Screen, txt } from '@/components/ui';
import { Chip, Gate, Header, Intro, Notice, social, useSpace } from '@/components/Social';
import { useTheme } from '@/lib/theme';
import { uploadPostVideo } from '@/native-features/media/ui';

type Kind = 'Text' | 'Video' | 'Link';
const intro = <Intro kicker="Share something" heading="Make it part of your feed" text="Write a post, add a clip, or share a link from another app." icon="create-outline" />;
export default function CreatePost() {
  return <Gate title="Create Post" intro={intro}>{(session) => <Composer session={session} />}</Gate>;
}

function Composer({ session }: { session: number }) {
  const t = useTheme();
  const router = useRouter();
  const { space, error: readError, refresh } = useSpace(session);
  const [kind, setKind] = useState<Kind>('Text');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [asset, setAsset] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [videoId, setVideoId] = useState('');
  const [channelId, setChannelId] = useState('');
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const picks = useRef(0);

  const pick = async () => {
    const n = ++picks.current;
    setError('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] });
      if (n !== picks.current || result.canceled || !result.assets[0]) return;
      const file = result.assets[0];
      if ((file.fileSize || 0) > 45 * 1024 * 1024) { setError('Choose a video smaller than 45 MB.'); return; }
      setAsset(file); setVideoId('');
    } catch (e) { if (n === picks.current) setError((e as Error).message); }
  };
  const publish = async () => {
    if (posting) return;
    setSaved(false);
    setError('');
    if (kind === 'Text' && !text.trim()) { setError('Write something first.'); return; }
    if (kind === 'Link' && !url.trim()) { setError('Paste a social link first.'); return; }
    if (kind === 'Video' && !asset) { setError('Choose a video first.'); return; }
    setPosting(true);
    try {
      let id = kind === 'Video' ? videoId : '';
      if (kind === 'Video' && asset && !id) { id = (await uploadPostVideo(asset, session)).id; setVideoId(id); }
      await social(session, 'POST', '/posts', { text, url: kind === 'Link' ? url.trim() : '', videoId: id, channelId });
      setText(''); setUrl(''); setAsset(null); setVideoId(''); setChannelId(''); setSaved(true);
    } catch (e) { setError((e as Error).message); }
    finally { setPosting(false); }
  };
  return <Screen scroll>
    <Header title="Create Post" />{intro}
    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
      {(['Text', 'Video', 'Link'] as const).map((label) => <Chip key={label} label={label} icon={label === 'Text' ? 'document-text-outline' : label === 'Video' ? 'videocam-outline' : 'link-outline'} active={label === kind} onPress={() => { if (!posting) { picks.current++; setKind(label); setError(''); setSaved(false); } }} />)}
    </View>
    <Card>
      <Field label={kind === 'Text' ? 'Post' : 'Caption (optional)'} value={text} onChangeText={(value) => { setText(value); setSaved(false); }} maxLength={1500} multiline editable={!posting} placeholder="What would you like to share?" style={{ minHeight: 102, textAlignVertical: 'top' }} />
      {kind === 'Link' && <>
        <Field label="Social link" value={url} onChangeText={setUrl} editable={!posting} autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={2000} placeholder="https://…" />
        <Text style={[txt.small, { color: t.muted }]}>YouTube, TikTok, Instagram, Discord, and Roblox links open on their original platform.</Text>
      </>}
      {kind === 'Video' && <>
        <Text style={[txt.small, { color: t.muted }]}>{asset ? asset.fileName || 'Video selected' : 'Pick a video up to 45 MB.'}</Text>
        {!posting && <Button plain label={asset ? 'Change video' : 'Choose video'} onPress={pick} />}
      </>}
      {!!space?.channels.length && <View style={{ gap: 8, marginTop: 12 }}>
        <Text style={[txt.small, { color: t.muted }]}>Post to</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="Personal feed" active={!channelId} onPress={() => { if (!posting) setChannelId(''); }} />
          {space.channels.map((row) => <Chip key={row.id} label={`# ${row.name}`} active={row.id === channelId} onPress={() => { if (!posting) setChannelId(row.id); }} />)}
        </View>
      </View>}
      {!!readError && <><Notice text={readError} /><Button plain label="Retry channels" onPress={refresh} /></>}
      <Notice text={error} />
      <Notice text={posting && kind === 'Video' ? 'Saving your video. This can take a minute.' : saved ? 'Posted to your Home Feed.' : ''} good />
      <Button loading={posting} label="Publish post" onPress={publish} />
      {saved && <Button plain label="Back to Home Feed" onPress={() => router.navigate('/')} />}
    </Card>
  </Screen>;
}
