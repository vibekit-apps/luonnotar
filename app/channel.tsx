import { useLocalSearchParams, useRouter } from 'expo-router';
import { Text } from 'react-native';
import { Empty, Screen, txt } from '@/components/ui';
import { Gate, Header, LoadState, useSpace } from '@/components/Social';
import { useTheme } from '@/lib/theme';
import { ChatRoom } from '@/native-features/chat/ui';

export default function ChannelScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <Gate title="Channel">{(session) => <Conversation session={session} id={id} />}</Gate>;
}

function Conversation({ session, id }: { session: number; id?: string }) {
  const t = useTheme();
  const router = useRouter();
  const { space, error, refresh } = useSpace(session);
  const channel = space?.channels.find((row) => row.id === id);
  return <Screen>
    <Header title={channel ? `# ${channel.name}` : 'Channel'} />
    {!space ? <LoadState error={error} retry={refresh} /> : channel ? <>
      <Text style={[txt.small, { color: t.muted }]}>Private channel in Luonnotar</Text>
      <ChatRoom room={channel.id} />
    </> : <Empty title="Channel not found" action="Back to Communities" onAction={() => router.replace('/communities')} />}
  </Screen>;
}
