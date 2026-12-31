// A labeled photo picker, kept out of components/ui.tsx so a screen without a
// photo never reads it. Built from the kit (ui.tsx) and lib/shrink-photo.ts.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '../lib/theme';
import { shrinkPhoto, type ShrunkPhoto } from '../lib/shrink-photo';
import { Button, font, txt } from './ui';

/** A labeled photo picker. Picks from the library (`camera` takes one instead), shrinks it with
 *  shrinkPhoto, shows it, and hands the result to onChange: send `photo.dataUrl` in JSON, or
 *  uploadFile it. `value` is what to show: a dataUrl, `fileUrl(url)` for an uploaded one, or null.
 *  `square` (pixels) cuts a centred square instead, as a profile photo is. `onBusy` hears when
 *  a picked photo is still being shrunk (true as the shrinking starts, false once onChange has it
 *  or it failed), so a form can hold its Save. Nothing is reported once the field is gone. */
export function PhotoField({ label, value, onChange, camera, square, onBusy }: { label: string; value?: string | null; onChange: (photo: ShrunkPhoto | null) => void; camera?: boolean; square?: number; onBusy?: (busy: boolean) => void }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Each press takes a number when it launches the picker, and only the newest
  // press may act on what comes back. The web picker can be dismissed with no
  // callback, so a press cannot wait for the one before it to finish.
  const latest = useRef(0);
  // Every press waiting on the picker or the shrink is void once the field is gone.
  useEffect(() => () => { latest.current++; }, []);
  const pick = async () => {
    const mine = ++latest.current;
    setError('');
    try {
      if (camera) {
        const allowed = (await ImagePicker.requestCameraPermissionsAsync()).granted;
        if (mine !== latest.current) return;
        if (!allowed) {
          setError('Allow the camera in Settings to take a photo.');
          return;
        }
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 };
      const picked = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (mine !== latest.current || picked.canceled || !picked.assets?.length) return;
      setBusy(true);
      onBusy?.(true);
      const photo = await shrinkPhoto(picked.assets[0], { square });
      if (mine === latest.current) onChange(photo);
    } catch (e: any) {
      if (mine === latest.current) setError(e?.message || "This photo can't be used. Try another.");
    } finally {
      if (mine === latest.current) { setBusy(false); onBusy?.(false); }
    }
  };
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={[txt.small, { fontFamily: font.semi, color: t.muted, marginBottom: 6 }]}>{label}</Text>
      <Pressable
        onPress={busy ? undefined : pick}
        accessibilityRole="button"
        accessibilityLabel={value ? `Change ${label}` : label}
        style={{ backgroundColor: t.card, borderRadius: 16, borderWidth: 1, borderColor: t.border, height: 180, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
      >
        {busy ? <ActivityIndicator color={t.accent} />
          : value ? <Image source={{ uri: value }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
          : <Text style={[txt.label, { color: t.accent }]}>{camera ? 'Take a photo' : 'Choose a photo'}</Text>}
      </Pressable>
      {!!value && !busy && <Button label="Remove photo" plain onPress={() => { latest.current++; onChange(null); }} />}
      {!!error && <Text style={[txt.small, { color: t.danger, marginTop: 6 }]}>{error}</Text>}
    </View>
  );
}
