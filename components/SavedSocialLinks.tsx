import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Empty, Field, txt } from '@/components/ui';
import { Chip, Glyph, Notice, openLink, social, type SavedLink } from '@/components/Social';
import { useTheme } from '@/lib/theme';

export function SavedSocialLinks({ session, group, rows, update }: { session: number; group: 'discord' | 'roblox'; rows: SavedLink[]; update: (rows: SavedLink[]) => void }) {
  const t = useTheme();
  const platform = group === 'roblox' ? 'Roblox' : 'Discord';
  const [id, setId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState('');
  const edit = (row?: SavedLink) => {
    if (busy) return;
    setId(row?.id || ''); setName(row?.name || ''); setUrl(row?.url || ''); setNote(''); setProblem(''); setConfirm('');
  };
  const save = async () => {
    setBusy(true); setProblem(''); setNote('');
    try {
      update(await social<SavedLink[]>(session, 'POST', '/links', { id, group, name, url }));
      setId(null); setNote('Link saved.');
    } catch (e) { setProblem((e as Error).message); }
    finally { setBusy(false); }
  };
  const remove = async (row: SavedLink) => {
    if (busy) return;
    if (confirm !== row.id) { setConfirm(row.id); setNote(''); setProblem(''); return; }
    setBusy(true); setProblem(''); setNote('');
    try {
      update(await social<SavedLink[]>(session, 'DELETE', `/links?group=${group}&id=${encodeURIComponent(row.id)}`));
      if (id === row.id) setId(null);
      setConfirm(''); setNote('Link removed.');
    } catch (e) { setProblem((e as Error).message); }
    finally { setBusy(false); }
  };
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
      <Text accessibilityRole="header" style={[txt.head, { color: t.text, flex: 1 }]}>{group === 'roblox' ? 'Saved links' : 'Discord shortcuts'}</Text>
      {id === null && <Chip icon="add" label="Add link" onPress={() => edit()} />}
    </View>
    {id !== null && <Card>
      <Field label="Link name" value={name} onChangeText={setName} maxLength={80} editable={!busy} placeholder={group === 'roblox' ? 'Game, group, or profile name' : 'Server or channel name'} />
      <Field label={`${platform} link`} value={url} onChangeText={setUrl} maxLength={2000} editable={!busy} placeholder="https://…" autoCorrect={false} autoCapitalize="none" keyboardType="url" />
      <Notice text={problem} />
      <Button label="Save link" loading={busy} onPress={save} />
      {!busy && <Button plain label="Cancel" onPress={() => { setId(null); setProblem(''); }} />}
    </Card>}
    {id === null && <Notice text={problem} />}
    <Notice text={note} good />
    {!rows.length && id === null && <Card><Empty title={`No ${platform} links yet`} text={group === 'roblox' ? 'Save a Roblox game, group, or profile to find it again quickly.' : 'Save an invite or a server link to open it in Discord.'} /></Card>}
    {rows.map((row) => <Card key={row.id}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
        <Glyph name={group === 'roblox' ? 'game-controller-outline' : 'logo-discord'} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={2} style={[txt.label, { color: t.text }]}>{row.name}</Text>
          <Text numberOfLines={1} style={[txt.small, { color: t.muted }]}>{row.url}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Chip label={`Open in ${platform}`} icon="open-outline" onPress={() => { setProblem(''); openLink(row.url, setProblem); }} />
        <Chip label="Edit" onPress={() => edit(row)} />
        <Chip label={confirm === row.id ? 'Confirm removal' : 'Remove'} onPress={() => remove(row)} />
        {confirm === row.id && <Chip label="Keep link" onPress={() => setConfirm('')} />}
      </View>
    </Card>)}
  </>;
}
