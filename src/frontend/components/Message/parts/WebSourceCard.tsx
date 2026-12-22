import { Citation } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { getFaviconUrls, type WebSource } from './webSource';

type WebSourceCardProps = {
  source: WebSource;
};

export function WebSourceCard({ source }: WebSourceCardProps) {
  const { t } = useTranslation();
  const citationNumber = source.citationNumber;
  const openLabel = t('chat.webSearch.openResult', {
    domain: source.siteName,
    title: source.title ?? source.siteName,
  });
  const accessibilityLabel = citationNumber
    ? `${t('chat.sources.title')} ${citationNumber}. ${openLabel}`
    : openLabel;

  return (
    <Citation
      accessibilityLabel={accessibilityLabel}
      icon={<WebSourceFavicon key={source.url} source={source} />}
      siteName={source.siteName}
      publishedDate={source.publishedDate}
      title={source.title}
      content={source.content}
      onPress={() => void openExternalUrl(source.url)}
    />
  );
}

export function WebSourceFavicon({ source }: WebSourceCardProps) {
  return <Citation.Icon faviconUrls={getFaviconUrls(source)} siteName={source.siteName} />;
}
