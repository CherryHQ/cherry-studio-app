import {
  MarkdownText as CherryMarkdownText,
  type MarkdownBlockRenderer,
  type MarkdownSelectionAction,
} from '@cherrystudio/ui/components';
import { normalizeFontSizeStep } from '@cherrystudio/ui/utils';
import { createContext, memo, type PropsWithChildren, use, useMemo } from 'react';

import { MermaidBlock } from '@/frontend/components/MermaidDiagram';
import { usePreference } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { FontSizeStep } from '@/shared/data/preference';

import { CITATION_LINK_PREFIX, resolveCitationLinkUrl } from '../../citationLink';

type MarkdownTextProps = {
  blocks?: Readonly<Record<string, MarkdownBlockRenderer>>;
  fontSizeStep?: FontSizeStep;
  isStreaming?: boolean;
  markdown: string;
  onLinkPress?: (url: string) => void;
  selectable?: boolean;
  selectionAction?: MarkdownSelectionAction;
};

type MarkdownTextConfig = ReturnType<typeof useMarkdownTextConfig>;
const MarkdownTextConfigContext = createContext<MarkdownTextConfig | null>(null);

function useMarkdownTextConfig(onImagePress?: (url: string) => void) {
  const [fontSizeStep] = usePreference('ui.font_size_step');
  const { t } = useI18n();
  const accessibilityLabels = useMemo(
    () => ({
      codeBlock: {
        unwrap: t('common.disableLineWrap'),
        wrap: t('common.wrapLines'),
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
    () => ({ accessibilityLabels, fontSizeStep, onImagePress, selectionMenuLabels }),
    [accessibilityLabels, fontSizeStep, onImagePress, selectionMenuLabels],
  );
}

export function MarkdownTextConfigProvider({
  children,
  onImagePress,
}: PropsWithChildren<{ onImagePress?: (url: string) => void }>) {
  const config = useMarkdownTextConfig(onImagePress);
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
  onLinkPress = handleLinkPress,
  selectable = true,
  selectionAction,
}: MarkdownTextProps & { config: MarkdownTextConfig }) {
  const renderers = useMemo(
    () => (blocks ? { ...blocks, ...blockRenderers } : blockRenderers),
    [blocks],
  );
  return (
    <CherryMarkdownText
      accessibilityLabels={config.accessibilityLabels}
      citationLinkPrefix={CITATION_LINK_PREFIX}
      fontSizeStep={normalizeFontSizeStep(fontSizeStep ?? config.fontSizeStep)}
      isStreaming={isStreaming}
      markdown={markdown}
      onImagePress={
        config.onImagePress && /data:image\//i.test(markdown) ? config.onImagePress : undefined
      }
      onLinkPress={onLinkPress}
      blockRenderers={renderers}
      selectable={selectable}
      selectionAction={selectionAction}
      selectionMenuLabels={config.selectionMenuLabels}
    />
  );
}

const blockRenderers = {
  mermaid: ({ source, fallback }) => <MermaidBlock fallback={fallback} source={source} />,
} satisfies Record<string, MarkdownBlockRenderer>;

function handleLinkPress(url: string) {
  void openExternalUrl(resolveCitationLinkUrl(url) ?? url);
}
