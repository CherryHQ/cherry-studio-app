import MonitorIcon from '@cherrystudio/app-icons/icons/monitor';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import {
  Composer,
  BackgroundPressExclusion,
  Button,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import {
  type ModelTypeFilter,
  useModelPickerData,
  useSelectedModelItem,
} from '@/frontend/components/ModelPicker';
import { useModelChoice } from '@/frontend/components/Policy';
import { capabilityPolicy } from '@/shared/data/managedPolicy';
import type { UniqueModelId } from '@/shared/data/types/model';

export type ChatDraftModelSetup = {
  modelId: UniqueModelId | null;
  modelType: ModelTypeFilter;
  returnTo: string;
};

type ChatDraftStateProps = {
  contentBottomInset: number;
  modelSetup?: ChatDraftModelSetup;
};

/** Conversation state before the first message is sent. */
export function ChatDraftState({ contentBottomInset, modelSetup }: ChatDraftStateProps) {
  return (
    <Composer.Clearance layout="greeting" contentBottomInset={contentBottomInset}>
      {modelSetup ? <LocalDraftContent {...modelSetup} /> : <DraftGreeting />}
    </Composer.Clearance>
  );
}

function DraftGreeting() {
  const { t } = useTranslation();

  return (
    <ContentStack size="narrow" align="center" gap="section">
      <Typography.SubsectionTitle align="center" emphasis="medium" numberOfLines={2}>
        {t('chat.draft.greeting')}
      </Typography.SubsectionTitle>
    </ContentStack>
  );
}

function LocalDraftContent({ modelId, modelType, returnTo }: ChatDraftModelSetup) {
  const { t } = useTranslation();
  const router = useRouter();
  const { allowedModelIds } = useModelChoice();
  const selected = useSelectedModelItem({
    enabled: !allowedModelIds && Boolean(modelId),
    modelId,
    modelType,
  });
  const needsCatalogFallback =
    !allowedModelIds && (!modelId || (selected.hasResolved && !selected.item));
  const { getModelItem, hasLoadedCatalog, modelItems } = useModelPickerData({
    enabled: needsCatalogFallback,
    modelType,
  });
  const openProviderSetup = useOpenProviderSetup(returnTo);

  // A managed Agent takes its model choices from the organization.
  const hasAvailableModel = Boolean(
    allowedModelIds ||
    (modelId && (!selected.hasResolved || selected.item)) ||
    !hasLoadedCatalog ||
    modelItems.length > 0 ||
    getModelItem(modelId),
  );
  const canAddProvider = capabilityPolicy('providerSettings').canEdit('providerSettings');

  if (hasAvailableModel) {
    return <DraftGreeting />;
  }

  if (!canAddProvider) {
    return (
      <ContentStack size="narrow" align="center" gap="compact">
        <Typography.SubsectionTitle align="center" numberOfLines={2}>
          {t('chat.draft.noAvailableModel')}
        </Typography.SubsectionTitle>
      </ContentStack>
    );
  }

  return (
    <ContentStack size="narrow" align="center" gap="panel">
      <Typography.SubsectionTitle align="center" numberOfLines={2}>
        {t('chat.draft.noProviderTitle')}
      </Typography.SubsectionTitle>
      <BackgroundPressExclusion>
        <Inline gap="control" justify="center" wrap>
          <Button
            haptic="light"
            icon={<PlusIcon />}
            onPress={openProviderSetup}
            shape="pill"
            size="sm"
            testID="chat-draft-add-provider"
            variant="secondary"
          >
            {t('modelPicker.addProvider')}
          </Button>
          <Button
            haptic="light"
            icon={<MonitorIcon />}
            onPress={() =>
              router.push({
                pathname: '/settings/provider/desktop-sync',
                params: { returnTo },
              })
            }
            shape="pill"
            size="sm"
            testID="chat-draft-desktop-sync"
            variant="secondary"
          >
            {t('settings.provider.desktopSync.title')}
          </Button>
        </Inline>
      </BackgroundPressExclusion>
    </ContentStack>
  );
}
