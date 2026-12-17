import {
  MarkdownText as CherryMarkdownText,
  type MarkdownBlockRenderer,
  type MarkdownSelectionAction,
  type MarkdownTableExpandEvent,
} from '@cherrystudio/ui/components';
import { normalizeFontSizeStep } from '@cherrystudio/ui/utils';
import {
  createContext,
  memo,
  type PropsWithChildren,
  use,
  useCallback,
  useMemo,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { TableFullscreenModal } from '@/frontend/components/FullscreenContent';
import { MermaidBlock } from '@/frontend/components/MermaidDiagram';
import { usePreference } from '@/frontend/data/hooks';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { FontSizeStep } from '@/shared/data/preference';

import { CITATION_LINK_PREFIX, resolveCitationLinkUrl } from '../citationLink';

type MarkdownTextProps = {
  blocks?: Readonly<Record<string, MarkdownBlockRenderer>>;
  fontSizeStep?: FontSizeStep;
  isStreaming?: boolean;
  markdown: string;
  selectable?: boolean;
  selectionAction?: MarkdownSelectionAction;
};

type MarkdownTextConfig = ReturnType<typeof useMarkdownTextConfig>;
const MarkdownTextConfigContext = createContext<MarkdownTextConfig | null>(null);

function useMarkdownTextConfig() {
  const [fontSizeStep] = usePreference('ui.font_size_step');
  const { t } = useTranslation();
  const accessibilityLabels = useMemo(
    () => ({
      codeBlock: {
        unwrap: t('common.disableLineWrap'),
        wrap: t('common.wrapLines'),
      },
      table: {
        expand: t('chat.fullscreen.expandTable'),
      },
    }),
    [t],
  );
  // The renderer presents its own copy menus natively, so it needs the labels up
  // front rather than reporting a press back to product code.
  const selectionMenuLabels = useMemo(
    () => ({
      copy: t('common.copy'),
      copyAsMarkdown: t('common.copyAsMarkdown'),
      copyCell: t('common.copyCell'),
      copyRow: t('common.copyRow'),
    }),
    [t],
  );
  return useMemo(
    () => ({ accessibilityLabels, fontSizeStep, selectionMenuLabels }),
    [accessibilityLabels, fontSizeStep, selectionMenuLabels],
  );
}

export function MarkdownTextConfigProvider({ children }: PropsWithChildren) {
  const config = useMarkdownTextConfig();
  return <MarkdownTextConfigContext value={config}>{children}</MarkdownTextConfigContext>;
}

export const MarkdownText = memo(function MarkdownText(props: MarkdownTextProps) {
  const config = use(MarkdownTextConfigContext);
  return config ? (
    <ConfiguredMarkdownText {...props} config={config} />
  ) : (
    <StandaloneMarkdownText {...props} />
  );
});

function StandaloneMarkdownText(props: MarkdownTextProps) {
  const config = useMarkdownTextConfig();
  return <ConfiguredMarkdownText {...props} config={config} />;
}

function ConfiguredMarkdownText({
  blocks,
  config,
  fontSizeStep,
  isStreaming = false,
  markdown,
  selectable = false,
  selectionAction,
}: MarkdownTextProps & { config: MarkdownTextConfig }) {
  const [expandedTable, setExpandedTable] = useState<string | null>(null);
  const handleExpandTable = useCallback((event: MarkdownTableExpandEvent) => {
    setExpandedTable(event.markdown);
  }, []);
  const handleCloseTable = useCallback(() => {
    setExpandedTable(null);
  }, []);
  const renderers = useMemo(
    () => (blocks ? { ...blocks, ...blockRenderers } : blockRenderers),
    [blocks],
  );
  return (
    <>
      <CherryMarkdownText
        accessibilityLabels={config.accessibilityLabels}
        citationLinkPrefix={CITATION_LINK_PREFIX}
        fontSizeStep={normalizeFontSizeStep(fontSizeStep ?? config.fontSizeStep)}
        isStreaming={isStreaming}
        markdown={markdown}
        onExpandTable={handleExpandTable}
        onLinkPress={handleLinkPress}
        blockRenderers={renderers}
        selectable={selectable}
        selectionAction={selectionAction}
        selectionMenuLabels={config.selectionMenuLabels}
      />
      {expandedTable ? (
        <TableFullscreenModal markdown={expandedTable} onClose={handleCloseTable} open />
      ) : null}
    </>
  );
}

const blockRenderers = {
  mermaid: ({ source, fallback }) => <MermaidBlock fallback={fallback} source={source} />,
} satisfies Record<string, MarkdownBlockRenderer>;

function handleLinkPress(url: string) {
  void openExternalUrl(resolveCitationLinkUrl(url) ?? url);
}
