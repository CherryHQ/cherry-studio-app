import { Analytics } from '@cherrystudio/ui/components';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RouteHeader } from '@/frontend/appShell/header';
import { InlineSearch } from '@/frontend/components/InlineSearch';

import { AiUsageRecords } from './components/AiUsageRecords';
import {
  type AiUsageRecordsRawParams,
  parseAiUsageRecordsRouteParams,
} from './utils/aiUsageRecordsRouteParams';

const AI_USAGE_SEARCH_MAX_LENGTH = 200;

export function AiUsageRecordsScreen() {
  const { i18n, t } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const {
    costCurrency: rawCostCurrency,
    filters: rawFilters,
    from: rawFrom,
    period: rawPeriod,
    scopeLabel: rawScopeLabel,
    to: rawTo,
  } = useLocalSearchParams<AiUsageRecordsRawParams>();
  const { costCurrency, filters, range, scopeLabel } = useMemo(
    () =>
      parseAiUsageRecordsRouteParams({
        costCurrency: rawCostCurrency,
        filters: rawFilters,
        from: rawFrom,
        period: rawPeriod,
        scopeLabel: rawScopeLabel,
        to: rawTo,
      }),
    [rawCostCurrency, rawFilters, rawFrom, rawPeriod, rawScopeLabel, rawTo],
  );
  const [searchDraft, setSearchDraft] = useState('');
  const [committedSearch, setCommittedSearch] = useState('');

  const handleSearchDraftChange = useCallback((value: string) => {
    setSearchDraft(value);
    if (value === '') {
      setCommittedSearch('');
    }
  }, []);

  const handleSearchSubmit = useCallback((value: string) => {
    setSearchDraft(value);
    setCommittedSearch(value.trim());
  }, []);

  const clearSearch = useCallback(() => {
    setSearchDraft('');
    setCommittedSearch('');
  }, []);

  const activeFilters = useMemo(
    () => ({ ...filters, search: committedSearch || undefined }),
    [committedSearch, filters],
  );

  return (
    <>
      <RouteHeader title={t('aiUsage.callDetails')} />
      <InlineSearch
        maxLength={AI_USAGE_SEARCH_MAX_LENGTH}
        onCancel={clearSearch}
        onChangeText={handleSearchDraftChange}
        onClear={clearSearch}
        onSubmit={handleSearchSubmit}
        placeholder={t('aiUsage.search')}
        value={searchDraft}
      />
      <Analytics.Page testID="ai-usage-records-content">
        <AiUsageRecords
          costCurrency={costCurrency}
          filters={activeFilters}
          locale={locale}
          range={range}
          scopeLabel={scopeLabel}
        />
      </Analytics.Page>
    </>
  );
}
