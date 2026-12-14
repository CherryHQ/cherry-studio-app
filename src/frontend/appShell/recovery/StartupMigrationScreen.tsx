import { Image, Typography, ProgressBar } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { use } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

import { getAppLogo } from '@/frontend/appShell/branding';
import { useStartupReadyAfterFrames } from '@/frontend/appShell/startup';
import i18n from '@/frontend/i18n';

const FALLBACK_COPY = {
  'recovery.migrating.description':
    'Optimizing your conversations and data. Keep Cherry Studio open while this finishes.',
  'recovery.migrating.preparing': 'Preparing local database…',
  'recovery.migrating.resumeHint': 'Progress is saved safely if interrupted.',
  'recovery.migrating.title': 'Updating local data',
} as const;

function translate(key: keyof typeof FALLBACK_COPY) {
  return i18n.isInitialized ? i18n.t(key) : FALLBACK_COPY[key];
}

export function StartupMigrationScreen({
  progress,
}: {
  progress: { completed: number; total: number };
}) {
  const reportReady = useStartupReadyAfterFrames();
  const insets = use(SafeAreaInsetsContext) ?? { bottom: 0, left: 0, right: 0, top: 0 };
  const { theme } = useUniwind();
  const logo = getAppLogo(theme === 'dark' ? 'dark' : 'light');

  const title = translate('recovery.migrating.title');
  const description = translate('recovery.migrating.description');
  const preparingLabel = translate('recovery.migrating.preparing');
  const resumeHint = translate('recovery.migrating.resumeHint');

  const percent =
    progress.total > 0 ? Math.floor((progress.completed / progress.total) * 100) : null;

  return (
    <View
      className="flex-1 bg-background px-8"
      onLayout={reportReady}
      style={{ paddingBottom: Math.max(insets.bottom, 16), paddingTop: insets.top }}
    >
      <ContentStack align="center" justify="center" size="fill">
        <View className="w-full -translate-y-3.5 items-center">
          <View className="mb-6 size-18 overflow-hidden rounded-3xl border border-border">
            <Image
              accessibilityIgnoresInvertColors
              className="size-full"
              contentFit="cover"
              source={logo}
            />
          </View>
          <ContentStack align="center" gap="compact">
            <Typography.SubsectionTitle align="center">{title}</Typography.SubsectionTitle>
            <Text className="max-w-71 text-center text-sm text-muted-foreground">
              {description}
            </Text>
          </ContentStack>
          <ProgressBar
            layout="panel"
            percent={percent}
            preparingLabel={preparingLabel}
            label={title}
          />
        </View>
      </ContentStack>
      <View className="items-center pb-2">
        <Text className="max-w-72 text-center text-xs text-muted-foreground">{resumeHint}</Text>
      </View>
    </View>
  );
}
