// The first tab. A working example of the one pattern every screen uses:
// load from this app's server with api() and show errors in words. While the
// server wakes, the app's frame covers the screen on its own (app/_layout.tsx).
// Replace it with the real app.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { Badge, Divider, Empty, Field, Hero, Row, Screen, Skeleton, gradient, tap, txt } from '@/components/ui';
import { api } from '@/lib/api';
import { useTheme } from '@/lib/theme';

type Item = { id: string; text: string; createdAt: string; when?: string };

// Shown while the list is empty, so the screen shows how a full list looks.
const SAMPLE: Item[] = [
  ['Morning run by the river', 'Today'],
  ['Book the table for Friday', 'Tomorrow'],
  ['Call the studio back', 'This week'],
].map(([text, when], i) => ({ id: `sample-${i}`, text, createdAt: '', when: `Sample · ${when}` }));

export default function Home() {
  const t = useTheme();
  const [items, setItems] = useState<Item[] | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setItems(await api<Item[]>('GET', '/api/items'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const add = async () => {
    const text = draft.trim();
    if (!text) { if (items) setError('Type something first.'); return; }
    setError('');
    try {
      const item = await api<Item>('POST', '/api/items', { text });
      setItems((prev) => [item, ...(prev || [])]);
      setDraft('');
      tap('success');
    } catch (e) {
      setError((e as Error).message);
      tap('error');
    }
  };

  const sample = items !== null && !items.length;
  const rows = sample ? SAMPLE : items || [];
  const tints = [t.accent, t.info, t.ok, t.accent2];
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <Screen title="My App" eyebrow={today}>
      <FlatList
        data={rows}
        keyExtractor={(i) => i.id}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 24 }}
        ItemSeparatorComponent={() => <Divider tiles />}
        ListHeaderComponent={
          <>
            <Hero
              eyebrow="On your list"
              value={items === null ? '–' : rows.length}
              note={items === null ? 'Loading your list…' : sample ? 'Samples until you add your own.' : rows.length === 1 ? 'item' : 'items'}
            />
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
              <View style={{ flex: 1 }}>
                <Field label="New item" value={draft} onChangeText={setDraft} onSubmitEditing={add} placeholder="Add an item" returnKeyType="done" />
              </View>
              <Pressable
                onPress={add}
                accessibilityRole="button"
                accessibilityLabel="Add"
                style={[gradient(t), { borderRadius: 16, height: 52, width: 52, marginBottom: 12, justifyContent: 'center', alignItems: 'center' }]}
              >
                <Ionicons name="add" size={26} color={t.onAccent} />
              </Pressable>
            </View>
            {!!error && items !== null && <Text style={[txt.small, { color: t.danger, marginBottom: 8 }]}>{error}</Text>}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8, marginBottom: 4 }}>
              <Text style={[txt.head, { color: t.text }]}>Your list</Text>
              {sample && <Badge label="Sample" />}
            </View>
            {items === null && (error ? <Empty title="Could not load your list" text={error} action="Try again" onAction={load} /> : <Skeleton />)}
          </>
        }
        renderItem={({ item, index }) => (
          <Row
            index={index}
            tile={[...item.text.trim()][0]}
            tint={tints[index % tints.length]}
            label={item.text}
            detail={item.when ?? new Date(item.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          />
        )}
      />
    </Screen>
  );
}
