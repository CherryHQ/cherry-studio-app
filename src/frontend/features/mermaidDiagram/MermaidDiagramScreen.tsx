import { ContentState } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import {
  MermaidSvgView,
  readMermaidViewerHandoff,
  useMermaidRender,
} from '@/frontend/components/MermaidDiagram';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

/** Full-screen, pinch-zoomable view of one Mermaid diagram opened from Markdown. */
export function MermaidDiagramScreen() {
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ handoff?: string | string[] }>();
  const source = readMermaidViewerHandoff(getSingleRouteParam(params.handoff));

  return (
    <>
      <RouteHeader title={t('mermaid.diagram')} />
      {source ? (
        <MermaidDiagramBody source={source} />
      ) : (
        <StateRegion placement="fill" spacing="card">
          <ContentState.Error title={t('mermaid.unavailable')} />
        </StateRegion>
      )}
    </>
  );
}

function MermaidDiagramBody({ source }: { source: string }) {
  const { t } = useTranslation();
  const theme = useProductColorScheme();
  const result = useMermaidRender(source, theme === 'dark');

  if (result?.status === 'rendered') return <MermaidSvgView {...result.view} variant="viewer" />;
  return (
    <StateRegion placement="fill" spacing="card">
      {result ? (
        <ContentState.Error title={t('mermaid.unavailable')} />
      ) : (
        <ContentState.Loading title={t('mermaid.rendering')} />
      )}
    </StateRegion>
  );
}
