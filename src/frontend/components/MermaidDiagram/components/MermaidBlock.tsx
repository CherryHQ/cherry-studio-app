import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import { Button, Glyph, WebSurface } from '@cherrystudio/ui/components';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

import { useClipboard } from '@/frontend/hooks/useClipboard';

import { useMermaidRender } from '../hooks/useMermaidRender';
import { createMermaidViewerHandoff } from '../utils/mermaidViewerHandoff';
import { MermaidSvgView } from './MermaidSvgView';

type MermaidBlockProps = {
  source: string;
  /** The fence as an ordinary code block, shown when the diagram cannot be rendered. */
  fallback: ReactElement;
};

/**
 * A complete Mermaid fence inside Markdown. It keeps the code block's frame and 192-point height,
 * so finishing a streamed fence or remounting a scrolled-away message does not move the transcript.
 */
export function MermaidBlock({ source, fallback }: MermaidBlockProps) {
  const { t } = useTranslation();
  const copyToClipboard = useClipboard();
  const theme = useProductColorScheme();
  const result = useMermaidRender(source, theme === 'dark');

  if (result?.status === 'failed') return fallback;

  const copy = async () => {
    await copyToClipboard(source, {
      success: t('mermaid.copied'),
      failure: t('mermaid.copyFailed'),
    });
  };
  const open = () => {
    router.push({
      pathname: '/mermaid-diagram',
      params: { handoff: createMermaidViewerHandoff(source) },
    });
  };

  return (
    <WebSurface.DiagramPreview
      title="mermaid"
      accessibilityHint={t('mermaid.openHint')}
      accessibilityLabel={t('mermaid.diagram')}
      loadingLabel={t('mermaid.rendering')}
      onPress={open}
      action={
        <Button
          accessibilityLabel={t('mermaid.copySource')}
          icon={<Glyph icon={CopyIcon} size="inherit" tone="muted" />}
          onPress={() => void copy()}
          size="sm"
          variant="ghost"
        />
      }
    >
      {result ? <MermaidSvgView {...result.view} variant="preview" /> : null}
    </WebSurface.DiagramPreview>
  );
}
