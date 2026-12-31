import { Button, Screen } from '@/components/ui';
import { Gate, Header, Intro, LoadState, Notice, useSpace } from '@/components/Social';
import { SavedSocialLinks } from '@/components/SavedSocialLinks';

const intro = <Intro kicker="Quick access" heading="Your Roblox shortcuts" text="Save links to games, groups, and profiles. Open them in Roblox without connecting an account." icon="game-controller-outline" />;
export default function RobloxLinks() {
  return <Gate title="Roblox Links" intro={intro}>{(session) => <Links session={session} />}</Gate>;
}

function Links({ session }: { session: number }) {
  const { space, error, refresh, update } = useSpace(session);
  return <Screen scroll>
    <Header title="Roblox Links" />{intro}
    {!space ? <LoadState error={error} retry={refresh} /> : <>
      {!!error && <><Notice text={error} /><Button label="Try again" plain onPress={refresh} /></>}
      <SavedSocialLinks session={session} group="roblox" rows={space.roblox} update={(roblox) => update({ roblox })} />
    </>}
  </Screen>;
}
