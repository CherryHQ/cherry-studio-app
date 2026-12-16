import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { ContentState } from '@cherrystudio/ui/components';
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { EmptyIllustration } from '@/frontend/components/EmptyIllustration';
import { useSkillsApi } from '@/frontend/hooks/skill';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { MarketplaceIcon } from './MarketplaceIcon';

const PREVIEW_SIZE = 4;

export function MarketplaceSkillLibraryPreview() {
  const { t } = useTranslation();
  const router = useRouter();
  const { agentId, sessionId } = useLocalSearchParams<{
    agentId?: string | string[];
    sessionId?: string | string[];
  }>();
  const library = useSkillsApi({ scope: 'library', limit: PREVIEW_SIZE });
  const title = t('skills.library');

  return (
    <View className="mx-auto w-full max-w-[880px] gap-2 px-4" testID="marketplace-my-skills">
      <Pressable
        accessibilityLabel={title}
        accessibilityRole="link"
        className="min-h-11 flex-row items-center gap-1 self-start active:opacity-60"
        onPress={() =>
          router.push({
            pathname: '/skills/library',
            params: {
              agentId: getSingleRouteParam(agentId),
              sessionId: getSingleRouteParam(sessionId),
            },
          })
        }
        testID="marketplace-my-skills-open"
      >
        <Text className="shrink text-base font-medium text-muted-foreground">{title}</Text>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </Pressable>
      {library.skills.length ? (
        <View className="flex-row gap-3">
          {library.skills.slice(0, PREVIEW_SIZE).map((skill) => (
            <LibraryItem
              key={skill.id}
              name={skill.name}
              onPress={() =>
                router.push({ pathname: '/skills/[skillId]', params: { skillId: skill.id } })
              }
              testID={`marketplace-installed-skill-${skill.id}`}
            >
              <MarketplaceIcon kind="skill" />
            </LibraryItem>
          ))}
        </View>
      ) : (
        <View className="min-h-8 justify-center">
          {library.isLoading ? (
            <ContentState.Loading layout="row" title={t('skills.loading')} />
          ) : library.error ? (
            <ContentState.Error
              layout="leading"
              primaryAction={{ children: t('common.retry'), onPress: () => void library.refetch() }}
              title={t('skills.loadFailed')}
            />
          ) : (
            <ContentState.Empty
              icon={<EmptyIllustration scene="collection" size="panel" />}
              title={t('skills.installedEmpty')}
            />
          )}
        </View>
      )}
    </View>
  );
}

function LibraryItem({
  children,
  name,
  onPress,
  testID,
}: {
  children: ReactNode;
  name: string;
  onPress(): void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityLabel={name}
      accessibilityRole="link"
      className="max-w-24 min-w-0 flex-1 items-center gap-2 rounded-xl px-1 py-1 active:bg-secondary"
      onPress={onPress}
      testID={testID}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {children}
      </View>
      <Text className="w-full text-center text-sm text-foreground" numberOfLines={2}>
        {name}
      </Text>
    </Pressable>
  );
}
