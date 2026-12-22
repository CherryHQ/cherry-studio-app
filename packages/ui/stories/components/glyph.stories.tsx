import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import { Button, ContentState, Glyph, Typography } from '@cherrystudio/ui/components';
import { Inline, StateRegion } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';

const meta = { title: 'Components/Glyph' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;
export const Slots: Story = {
  render: () => (
    <Inline gap="item">
      <Glyph icon={CheckIcon} tone="success" size="caption" />
      <Typography.Compact>
        Copied <Typography.Span tone="muted">just now</Typography.Span>
      </Typography.Compact>
      <Glyph icon={CopyIcon} size="message" tone="muted" />
      <Button accessibilityLabel="Copy" icon={<Glyph icon={CopyIcon} size="inherit" />} />
    </Inline>
  ),
};
export const Empty: Story = {
  render: () => (
    <StateRegion spacing="sheet">
      <ContentState.Empty
        icon={<Glyph size="empty" tone="subtle" icon={CopyIcon} />}
        title="No copies"
      />
    </StateRegion>
  ),
};
