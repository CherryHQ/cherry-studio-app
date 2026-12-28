import type { PropsWithChildren, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { CardContainer } from '../../../layout/card-container';
import { ContentStack } from '../../../layout/content-stack';
import { Typography } from '../../typography';

function Details({ children }: PropsWithChildren) {
  return <ScrollView contentContainerClassName="gap-5 px-5 pb-6 pt-2">{children}</ScrollView>;
}

function Excerpt({
  label,
  action,
  children,
}: PropsWithChildren<{ label: string; action: ReactNode }>) {
  return (
    <ContentStack gap="compact">
      <View className="flex-row items-center justify-between gap-2 px-1">
        <Typography.Caption emphasis="medium">{label}</Typography.Caption>
        {action}
      </View>
      <CardContainer className="border-continuous">{children}</CardContainer>
    </ContentStack>
  );
}

function Group({ label, children }: PropsWithChildren<{ label: string }>) {
  return (
    <ContentStack gap="compact">
      <Typography.Caption className="px-1" emphasis="medium">
        {label}
      </Typography.Caption>
      {children}
    </ContentStack>
  );
}

function Value({ children }: PropsWithChildren) {
  return (
    <Typography.Body className="max-w-56" numberOfLines={1}>
      {children}
    </Typography.Body>
  );
}

export const MediaDetails = Object.assign(Details, { Excerpt, Group, Value });
