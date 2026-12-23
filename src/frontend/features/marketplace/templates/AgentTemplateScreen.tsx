import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import { Button, ContentState, useToast, Typography, Catalog } from '@cherrystudio/ui/components';
import {
  ContentStack,
  Inline,
  PageContainer,
  PageFooter,
  StateRegion,
} from '@cherrystudio/ui/layout';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { MarkdownText } from '@/frontend/components/MarkdownText';
import { useAgentTemplateCatalog } from '@/frontend/data/agentTemplates';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import type { AgentTemplate } from '@/shared/data/types/agentTemplate';

import { TEMPLATE_COLLECTION_TITLE_KEYS } from './templateCategories';

/** One template's page: who it is, its complete instructions, and a single create action. */
export function AgentTemplateScreen() {
  const { t, i18n } = useTranslation();
  const params = useLocalSearchParams<{
    templateId?: string | string[];
    templateLanguage?: string | string[];
  }>();
  const language =
    getSingleRouteParam(params.templateLanguage) ?? i18n.resolvedLanguage ?? i18n.language;
  const { catalog, isLoading, isFetching, error, refetch } = useAgentTemplateCatalog(language);
  const template = catalog?.templates.find(
    (item) => item.id === getSingleRouteParam(params.templateId),
  );

  if (template) return <AgentTemplatePage language={language} template={template} />;

  return (
    <>
      <RouteHeader title={t('marketplace.templates.details')} />
      <StateRegion placement="page">
        {isLoading || isFetching ? (
          <ContentState.Loading title={t('marketplace.templates.loading')} />
        ) : (
          <ContentState.Error
            title={t(
              error ? 'marketplace.templates.loadFailed' : 'marketplace.templates.unavailable',
            )}
            primaryAction={
              error ? { children: t('common.retry'), onPress: () => void refetch() } : undefined
            }
          />
        )}
      </StateRegion>
    </>
  );
}

function AgentTemplatePage({ language, template }: { language: string; template: AgentTemplate }) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const router = useRouter();
  const { toast } = useToast();

  const labels = template.categories.length
    ? template.categories.map((category) => t(TEMPLATE_COLLECTION_TITLE_KEYS[category]))
    : template.group;

  function createFromTemplate() {
    if (!navigation.isFocused()) return;
    router.push(
      destinations.createAgent({
        templateId: template.id,
        templateLanguage: language,
        startChat: true,
      }),
    );
  }

  async function copyInstructions() {
    try {
      await Clipboard.setStringAsync(template.prompt);
      toast.show({ label: t('marketplace.templates.copied'), variant: 'success' });
    } catch {
      toast.show({ label: t('marketplace.templates.copyFailed'), variant: 'danger' });
    }
  }

  return (
    <>
      <RouteHeader
        title={t('marketplace.templates.details')}
        rightActions={
          template.prompt
            ? [
                {
                  accessibilityLabel: t('marketplace.templates.copy'),
                  icon: CopyIcon,
                  key: 'template-copy',
                  nativeIcon: require('@/assets/header-toolbar/copy.png'),
                  onPress: () => void copyInstructions(),
                  testID: 'template-copy',
                  type: 'icon',
                },
              ]
            : undefined
        }
      />
      <PageContainer flex gutter="none" surface="background">
        <Catalog.Details testID="template-details-content">
          <ContentStack gap="group">
            <Inline gap="group">
              <Catalog.Mark emoji={template.emoji} name={template.name} size="large" />
              <ContentStack gap="tight" size="remaining">
                <Typography.SectionTitle accessibilityRole="header" selectable>
                  {template.name}
                </Typography.SectionTitle>
                {labels.length ? (
                  <Typography.Description>{labels.join(' · ')}</Typography.Description>
                ) : null}
              </ContentStack>
            </Inline>
            {template.description ? (
              <Typography.Body tone="muted" selectable>
                {template.description}
              </Typography.Body>
            ) : null}
          </ContentStack>
          {template.prompt ? (
            <ContentStack gap="compact">
              <Typography.Heading accessibilityRole="header">
                {t('agent.form.instructions')}
              </Typography.Heading>
              <MarkdownText markdown={template.prompt} />
            </ContentStack>
          ) : null}
        </Catalog.Details>
        <PageFooter divided>
          <Button onPress={createFromTemplate} size="lg" testID="template-create">
            {t('marketplace.templates.create')}
          </Button>
        </PageFooter>
      </PageContainer>
    </>
  );
}
