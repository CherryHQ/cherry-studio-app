import { Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { PluginIcon } from '@/frontend/components/PluginIcon';

import { PluginPage } from '../../components/PluginPage';
import { BUILTIN_TOOLS, type BuiltinToolId } from '../builtinTools';

/** All built-in capability pages share the same identity and content layout. */
export function BuiltinToolPage({
  toolId,
  children,
}: {
  toolId: BuiltinToolId;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const tool = BUILTIN_TOOLS[toolId];
  const name = t(tool.nameKey);
  return (
    <>
      <RouteHeader title={name} />
      <PluginPage testID={`builtin-tool-${toolId}`}>
        <Inline gap="group">
          <PluginIcon glyph={tool.glyph} size="large" />
          <ContentStack gap="tight" size="remaining">
            <Typography.SectionTitle accessibilityRole="header">{name}</Typography.SectionTitle>
            <Typography.Description>{t(tool.summaryKey)}</Typography.Description>
          </ContentStack>
        </Inline>
        {children}
      </PluginPage>
    </>
  );
}
