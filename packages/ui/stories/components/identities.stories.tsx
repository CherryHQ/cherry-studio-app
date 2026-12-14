import {
  AvatarTrigger,
  AvatarRing,
  BrandAvatar,
  IdentityAvatar,
} from '@cherrystudio/ui/components';
import { fitProviderIcon, resolveProviderIcon } from '@cherrystudio/ui/icons';
import { avatarMetrics, ContentStack, Inline } from '@cherrystudio/ui/layout';
import type { Meta, StoryObj } from '@storybook/react-native';

const meta = { title: 'Components/Identities' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

export const IdentityAndBrand: Story = {
  render: () => {
    const artwork = fitProviderIcon(resolveProviderIcon('openai')!);
    return (
      <ContentStack gap="group">
        <Inline gap="item" align="center">
          <BrandAvatar label="Example" />
          <BrandAvatar label="OpenAI">
            <BrandAvatar.Icon source={artwork} />
          </BrandAvatar>
          <BrandAvatar label="OpenAI" shape="circle" size={40}>
            <BrandAvatar.Icon source={artwork} />
          </BrandAvatar>
          <BrandAvatar label="Acme" size={avatarMetrics.attribution} />
          <BrandAvatar label="Acme" size={avatarMetrics.record} />
          <BrandAvatar.Mark initial="O" artwork={artwork} />
        </Inline>
        <Inline gap="item" align="center">
          <IdentityAvatar accessibilityLabel="Profile" emoji="🍒" />
          <IdentityAvatar accessibilityLabel="Edit" initial="A" size={60} editIcon="pencil" />
          <AvatarTrigger
            ratios={[0.72, 0.18]}
            ring={(props) => <AvatarRing {...props} artwork={artwork.light} />}
          >
            <IdentityAvatar
              accessibilityLabel="Usage"
              initial="J"
              size={avatarMetrics.menu.image}
            />
          </AvatarTrigger>
        </Inline>
      </ContentStack>
    );
  },
};
