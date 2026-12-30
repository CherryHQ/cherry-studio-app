import { Section, Typography } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';

export type AgentCapabilityItem = {
  key: string;
  name: string;
  description?: string;
  enabled: boolean;
};

function CapabilitySection({
  title,
  items,
}: {
  title: string;
  items?: readonly AgentCapabilityItem[];
}) {
  const { t } = useI18n();
  if (!items?.length) return null;

  return (
    <Section title={title}>
      {items.map((item) => {
        const description = item.description?.trim() || undefined;
        return (
          <Section.Item
            key={item.key}
            label={item.name}
            description={description}
            trailing={
              <Typography.Compact align="right" tone={item.enabled ? 'default' : 'muted'}>
                {t(item.enabled ? 'teamAgent.enabled' : 'teamAgent.disabled')}
              </Typography.Compact>
            }
          />
        );
      })}
    </Section>
  );
}

/** Shared read-only Skills / MCP / Knowledge Bases sections for Team and Remote Agent detail sheets. */
export function AgentCapabilitySections({
  skills,
  mcps,
  knowledgeBases,
}: {
  skills?: readonly AgentCapabilityItem[];
  mcps?: readonly AgentCapabilityItem[];
  knowledgeBases?: readonly AgentCapabilityItem[];
}) {
  const { t } = useI18n();

  return (
    <>
      <CapabilitySection items={skills} title={t('skills.title')} />
      <CapabilitySection items={mcps} title="MCP" />
      <CapabilitySection items={knowledgeBases} title={t('remoteAgent.detail.knowledgeBases')} />
    </>
  );
}
