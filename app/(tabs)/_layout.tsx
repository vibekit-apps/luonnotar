// The tab bar: one entry per file in this folder. To rename a tab change its
// `title`; to add one, add a file here and a Tabs.Screen for it; to drop one,
// delete its file and its Tabs.Screen. Icons: https://icons.expo.fyi (Ionicons).
import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { useWindowDimensions, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font } from '@/components/ui';
import { useTheme } from '@/lib/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];
// The tab bar hands over its tint as a ColorValue; the theme's tints are strings.
const icon = (name: IconName) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} size={size} color={typeof color === 'string' ? color : undefined} />;

export default function TabsLayout() {
  const t = useTheme();
  // On a tablet or a computer the tabs sit together under the 600-wide column, not spread edge to edge.
  // This padding replaces the bar's own side insets, so it never drops below the larger one (a phone on
  // its side); one value for both edges, since right-to-left layouts swap left and right.
  const { width } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  const side = Math.max(0, (width - 600) / 2);
  return (
    <Tabs backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.accent,
        tabBarInactiveTintColor: t.muted,
        tabBarStyle: { backgroundColor: t.bg, borderTopColor: t.border, paddingHorizontal: Math.max(side, inset.left, inset.right) },
        tabBarLabelPosition: 'below-icon',
        tabBarItemStyle: { maxWidth: 200, minHeight: 48 },
        tabBarLabelStyle: { fontFamily: font.semi, fontSize: width >= 768 ? 13 : 10, lineHeight: width >= 768 ? 16 : 13, flexShrink: 0 },
        tabBarIconStyle: { height: 24 }, // leaves the label its full line under the icon
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home Feed', tabBarIcon: icon('albums-outline') }} />
      <Tabs.Screen name="communities" options={{ title: 'Communities', tabBarIcon: icon('chatbubbles-outline') }} />
      <Tabs.Screen name="roblox" options={{ title: 'Roblox Links', tabBarIcon: icon('game-controller-outline') }} />
      <Tabs.Screen name="create" options={{ title: 'Create Post', tabBarIcon: icon('add-circle-outline') }} />
    </Tabs>
  );
}
