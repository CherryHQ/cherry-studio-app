import { Button, SignInPage, ProgressPage, FirstUse } from '@cherrystudio/ui/components';
import { fitProviderIcon, resolveProviderIcon } from '@cherrystudio/ui/icons';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/First use' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

function Setup() {
  const [welcome, setWelcome] = useState(true);
  const [checked, setChecked] = useState(false);
  return (
    <FirstUse
      startupCoverVisible={false}
      brandName="Cherry Studio"
      variant={welcome ? 'welcome' : 'step'}
      back={welcome ? undefined : { label: 'Back', onPress: () => setWelcome(true) }}
      title={welcome ? 'Welcome' : 'Preferences'}
      step={{ current: 1, total: 2, label: 'Step 1 of 2' }}
      footer={
        <FirstUse.Button onPress={() => setWelcome(!welcome)}>
          {welcome ? 'Start' : 'Restart'}
        </FirstUse.Button>
      }
    >
      {welcome ? null : (
        <FirstUse.Choice title="Show tips" checked={checked} onPress={() => setChecked(!checked)} />
      )}
    </FirstUse>
  );
}

export const WelcomeToStep: Story = { render: () => <Setup /> };

const exampleLogo = fitProviderIcon(resolveProviderIcon('openai')!).light;
export const SignIn: Story = {
  render: () => (
    <SignInPage title="Sign in" logo={exampleLogo} description="Connect to your account">
      <Button>Continue</Button>
    </SignInPage>
  ),
};
export const Startup: Story = {
  render: () => (
    <ProgressPage
      logo={exampleLogo}
      title="Preparing"
      description="Getting your workspace ready"
      preparingLabel="Starting"
      percent={62}
      resumeHint="Progress is saved."
    />
  ),
};
