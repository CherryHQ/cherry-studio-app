import { Section } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PluginIcon } from '@/frontend/components/PluginIcon';
import { usePreference } from '@/frontend/data/hooks';

import { BUILTIN_TOOL_IDS, BUILTIN_TOOLS, getWebSearchProviderDisplayName } from '../builtinTool';
import { PluginRow } from './PluginRow';

/** Application-owned tools; each row names the provider currently serving it. */
export function BuiltinToolGroup() {
  const { t } = useTranslation();
  const router = useRouter();
  const [webSearchProviderId] = usePreference('chat.web_search.default_search_keywords_provider');
  const [fetchUrlsProviderId] = usePreference('chat.web_search.default_fetch_urls_provider');
  const providerIds = { fetchUrls: fetchUrlsProviderId, webSearch: webSearchProviderId };

  return (
    <Section testID="plugins-builtin-tools" title={t('plugins.builtinTools.title')}>
      {BUILTIN_TOOL_IDS.map((toolId) => {
        const tool = BUILTIN_TOOLS[toolId];
        if (toolId === 'documentParser' || toolId === 'ocr')
          return <FileToolRow key={toolId} toolId={toolId} />;
        return (
          <PluginRow
            description={t(tool.summaryKey)}
            icon={<PluginIcon glyph={tool.glyph} />}
            key={toolId}
            onPress={() => router.push(tool.pathname)}
            status={{
              label: getWebSearchProviderDisplayName(t, providerIds[toolId]),
              tone: 'default',
            }}
            testID={`plugins-builtin-tool-${toolId}`}
            title={t(tool.nameKey)}
          />
        );
      })}
    </Section>
  );
}

function FileToolRow({ toolId }: { toolId: 'documentParser' | 'ocr' }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [selected] = usePreference(
    toolId === 'documentParser' ? 'file.document_parser.mode' : 'file.ocr.engine',
  );
  const tool = BUILTIN_TOOLS[toolId];
  return (
    <PluginRow
      description={t(tool.summaryKey)}
      icon={<PluginIcon glyph={tool.glyph} />}
      onPress={() => router.push(tool.pathname)}
      status={{
        label:
          selected === 'deepseek'
            ? 'DeepSeek'
            : toolId === 'documentParser'
              ? t(`settings.documentParser.${selected}`)
              : t('plugins.builtinTools.ocr.local'),
        tone: 'default',
      }}
      testID={`plugins-builtin-tool-${toolId}`}
      title={t(tool.nameKey)}
    />
  );
}
