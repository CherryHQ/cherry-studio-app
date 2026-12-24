import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { useI18n } from '@/frontend/i18n';

import { getPaintingTemplates } from '../utils/paintingTemplates';

/** The bundled templates in the app language; shared by the gallery strip and the stage. */
export function usePaintingTemplates() {
  const { locale } = useI18n();
  const language = locale;
  return useQuery({
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => getPaintingTemplates(language, signal),
    queryKey: ['painting-templates', language],
    staleTime: Infinity,
  });
}
