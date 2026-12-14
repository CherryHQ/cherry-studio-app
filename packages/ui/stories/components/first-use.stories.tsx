import { FirstUse } from '@cherrystudio/ui/components';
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
