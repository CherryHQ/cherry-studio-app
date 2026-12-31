import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import { Button } from '@ui/components/button';
import { ContentStack } from '@ui/layout/content-stack';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { DisclosureContent } from '../disclosure-content';
import { DisclosureFields } from '../disclosure-fields';
import { DisclosureTitle } from '../disclosure-title';

function Panel({
  expanded,
  children,
  testID,
}: {
  expanded: boolean;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <DisclosureContent animateOnMount={false} testID={testID}>
      {expanded ? <View className="gap-3 px-4 pt-2 pb-3">{children}</View> : null}
    </DisclosureContent>
  );
}

function Collapse({
  children,
  onPress,
  testID,
}: {
  children: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <ContentStack align="center">
      <Button icon={<ChevronUpIcon />} onPress={onPress} size="xs" testID={testID} variant="ghost">
        {children}
      </Button>
    </ContentStack>
  );
}

export const DisclosurePanel = Object.assign(Panel, {
  Title: DisclosureTitle,
  Fields: DisclosureFields,
  Collapse,
});
