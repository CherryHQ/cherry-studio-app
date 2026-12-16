import { DisclosurePanel, IdentityAvatar, Section } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';
import { useState } from 'react';

const meta = { title: 'Components/DisclosurePanel' } satisfies Meta;
export default meta;

export const ExpandableDetails: StoryObj<typeof meta> = {
  render: function Expandable() {
    const [expanded, setExpanded] = useState(true);
    return (
      <ContentStack gap="item">
        <DisclosurePanel.Title
          renderAvatar={(size) => (
            <IdentityAvatar accessibilityLabel="Example" initial="E" size={size} />
          )}
          expanded={expanded}
          hint="Toggle details"
          label="Example"
          onToggle={() => setExpanded(!expanded)}
          pending
          pendingLabel="Updating"
        />
        <DisclosurePanel expanded={expanded}>
          <DisclosurePanel.Fields>
            <Section>
              <Section.Item label="Status" trailing={<Section.Value>Connected</Section.Value>} />
            </Section>
          </DisclosurePanel.Fields>
          <DisclosurePanel.Collapse onPress={() => setExpanded(false)}>
            Close
          </DisclosurePanel.Collapse>
        </DisclosurePanel>
      </ContentStack>
    );
  },
};
