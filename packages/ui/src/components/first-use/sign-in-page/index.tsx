import { Image, type ImageProps } from '@ui/components/image';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { CONTENT_WIDTH_CLASSES } from '@ui/layout/content-width';
import { cn } from '@ui/utils/cn';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type SignInPageProps = {
  logo: ImageProps['source'];
  title: string;
  description?: string;
  layout?: 'split' | 'wide' | 'compact';
  headerAction?: ReactNode;
  identity?: ReactNode;
  children: ReactNode;
};

function Page({
  logo,
  title,
  description,
  layout,
  headerAction,
  identity,
  children,
}: SignInPageProps) {
  const insets = useSafeAreaInsets();
  const isFoldSplit = layout === 'split';
  const isWide = layout === 'wide';
  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
    >
      {headerAction ? <View className="flex-row px-4 py-2">{headerAction}</View> : null}
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerClassName={
          isFoldSplit
            ? 'flex-grow flex-row items-center justify-center gap-8 px-8 pb-4'
            : 'flex-grow justify-between gap-8 pb-4'
        }
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View
          className={
            isFoldSplit
              ? 'flex-1 items-center justify-center gap-5 px-8 py-12'
              : `mx-auto ${CONTENT_WIDTH_CLASSES.compact} flex-grow items-center justify-center gap-5 px-8 py-12`
          }
        >
          <Image accessibilityIgnoresInvertColors className="size-20 rounded-2xl" source={logo} />
          <ContentStack align="center" gap="item">
            <Typography.Title accessibilityRole="header" align="center">
              {title}
            </Typography.Title>
            {description ? (
              <Typography.Body align="center" tone="muted">
                {description}
              </Typography.Body>
            ) : null}
            {identity}
          </ContentStack>
        </View>
        <View
          className={
            isFoldSplit
              ? `mx-auto ${CONTENT_WIDTH_CLASSES.compact} flex-1 justify-center gap-4 px-6`
              : isWide
                ? `mx-auto ${CONTENT_WIDTH_CLASSES.compact} gap-4 px-6`
                : 'gap-4 px-6'
          }
        >
          {children}
        </View>
      </ScrollView>
    </View>
  );
}

function Identity({
  icon,
  label,
  action,
  centered,
}: {
  icon: ReactNode;
  label: string;
  action?: ReactNode;
  centered?: boolean;
}) {
  return (
    <View
      className={cn(
        'min-w-0 flex-row items-center gap-1.5 rounded-full bg-secondary px-3.5 py-1.5',
        centered ? 'self-center' : 'self-start',
      )}
    >
      {icon}
      <Typography.Compact className="min-w-0 shrink" emphasis="medium" numberOfLines={1}>
        {label}
      </Typography.Compact>
      {action ? (
        <>
          <View className="mx-1 h-3.5 w-px bg-border" />
          {action}
        </>
      ) : null}
    </View>
  );
}

function Divider({ children }: { children: string }) {
  return (
    <Inline gap="item">
      <View className="h-px flex-1 bg-border" />
      <Typography.Description>{children}</Typography.Description>
      <View className="h-px flex-1 bg-border" />
    </Inline>
  );
}

export const SignInPage = Object.assign(Page, { Identity, Divider });
