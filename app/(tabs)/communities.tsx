import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Empty, Field, Screen, txt } from '@/components/ui';
import { Channel, Chip, Gate, Header, Intro, LoadState, Notice, social, useSpace } from '@/components/Social';
import { SavedSocialLinks } from '@/components/SavedSocialLinks';
import { useTheme } from '@/lib/theme';

const intro = <Intro kicker="Your spaces" heading="A place for each topic" text="Make private, Discord-style channels in Luonnotar or open your saved Discord shortcuts." icon="chatbubbles-outline" />;
export default function Communities() {
  return <Gate title="Communities" intro={intro}>{(session) => <Channels session={session} />}</Gate>;
}

function Channels({ session }: { session: number }) {
  const t = useTheme();
  const router = useRouter();
  const { space, error, refresh, update } = useSpace(session);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const create = async () => {
    if (!space || busy) return;
    setBusy(true); setProblem(''); setNote('');
    try {
      const row = await social<Channel>(session, 'POST', '/channels', { name });
      update({ channels: [...space.channels, row] });
      setName(''); setAdding(false); setNote('Channel created.');
    } catch (e) { setProblem((e as Error).message); }
    finally { setBusy(false); }
  };
  return <Screen scroll>
    <Header title="Communities" />{intro}
    {!space ? <LoadState error={error} retry={refresh} /> : <>
      {!!error && <><Notice text={error} /><Button label="Try again" plain onPress={refresh} /></>}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
        <Text accessibilityRole="header" style={[txt.head, { color: t.text, flex: 1 }]}>Your channels</Text>
        {!adding && <Chip icon="add" label="New channel" onPress={() => { setAdding(true); setNote(''); }} />}
      </View>
      {adding && <Card>
        <Field label="Channel name" placeholder="For example, Gaming" value={name} onChangeText={setName} maxLength={48} editable={!busy} />
        <Notice text={problem} />
        <Button label="Create channel" loading={busy} onPress={create} />
        {!busy && <Button plain label="Cancel" onPress={() => { setAdding(false); setProblem(''); }} />}
      </Card>}
      <Notice text={note} good />
      {!!space.channels.length && <Card><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {space.channels.map((row) => <Chip key={row.id} label={row.name} icon="chatbubble-outline" onPress={() => router.push({ pathname: '/channel', params: { id: row.id } })} />)}
      </View></Card>}
      {!space.channels.length && !adding && <Card><Empty title="No channels yet" text="Create a channel and start a conversation in your private space." /></Card>}
      <SavedSocialLinks session={session} group="discord" rows={space.discord} update={(discord) => update({ discord })} />
    </>}
  </Screen>;
}
