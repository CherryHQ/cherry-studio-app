import {
  Accordion,
  Button,
  Input,
  ProgressBar,
  ProgressRing,
  type ProgressRingTone,
  ProgressSteps,
  type ProgressStepItem,
  RecoveryNotice,
  TextField,
  Typography,
} from '@cherrystudio/ui/components';
import { ActionRow, ContentStack, Inline } from '@cherrystudio/ui/layout';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { chatHref } from '@/frontend/appShell/navigation/chat/chatRoute';
import { useBackendModule } from '@/frontend/data/BackendProvider';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import {
  DeepseekImportError,
  type DeepseekImportErrorCode,
  type DeepseekImportProgress,
  type DeepseekImportResult,
} from '@/shared/contracts/deepseekImport';
import {
  detectDeepseekExportUrlCandidate,
  parseDeepseekExportUrl,
} from '@/shared/utils/deepseekExportUrl';

import { SettingsScrollPage } from '../../components/SettingsScrollPage';

type ImportPhase = 'link' | 'downloading' | 'reading' | 'importing';

type LinkInspection =
  | { status: 'empty' }
  | { status: 'valid'; normalizedUrl: string }
  | { status: 'invalid'; code: 'invalid-link' | 'share-link' | 'expired-link' };

type ImportOutcome =
  | { kind: 'success'; result: DeepseekImportResult }
  | {
      kind: 'error';
      code: DeepseekImportErrorCode;
      reasonCode?: DeepseekImportError['reasonCode'];
      phase: ImportPhase;
      percent: number | null;
    };

const ERROR_KEYS = {
  invalid: 'settings.data.deepseek.error.invalid',
  unsupported: 'settings.data.deepseek.error.unsupported',
  empty: 'settings.data.deepseek.error.empty',
  'too-large': 'settings.data.deepseek.error.tooLarge',
  'disk-space': 'settings.data.deepseek.error.diskSpace',
  busy: 'settings.data.deepseek.error.busy',
  failed: 'settings.data.deepseek.error.failed',
  'invalid-link': 'settings.data.deepseek.error.invalidLink',
  'share-link': 'settings.data.deepseek.error.shareLink',
  'expired-link': 'settings.data.deepseek.error.expiredLink',
  download: 'settings.data.deepseek.error.download',
} as const satisfies Record<DeepseekImportErrorCode, string>;

const PHASE_ORDER: Record<ImportPhase, number> = {
  link: 0,
  downloading: 1,
  reading: 2,
  importing: 3,
};

const STEP_LABEL_KEYS = {
  link: 'settings.data.deepseek.step.link',
  downloading: 'settings.data.deepseek.step.download',
  reading: 'settings.data.deepseek.step.read',
  importing: 'settings.data.deepseek.step.import',
} as const satisfies Record<ImportPhase, string>;

function inspectLink(raw: string): LinkInspection {
  if (!raw.trim()) return { status: 'empty' };
  try {
    return { status: 'valid', normalizedUrl: parseDeepseekExportUrl(raw) };
  } catch (error) {
    const code = error instanceof DeepseekImportError ? error.code : 'invalid-link';
    if (code === 'share-link' || code === 'expired-link') {
      return { status: 'invalid', code };
    }
    return { status: 'invalid', code: 'invalid-link' };
  }
}

function errorMessageKey(
  code: DeepseekImportErrorCode,
  reasonCode?: DeepseekImportError['reasonCode'],
): string {
  if (code === 'download' && reasonCode === 'rate-limited') {
    return 'settings.data.deepseek.error.rateLimited';
  }
  if (code === 'invalid' && reasonCode === 'schema-invalid') {
    return ERROR_KEYS.unsupported;
  }
  return ERROR_KEYS[code];
}

function computeOverallPercent(progress: DeepseekImportProgress | undefined): number | null {
  if (!progress) return null;
  if (progress.phase === 'downloading') {
    if (!progress.total || progress.total <= 0) return null;
    return 5 + Math.round(Math.min(1, progress.completed / progress.total) * 45);
  }
  if (progress.phase === 'reading') {
    const ratio = progress.total > 0 ? Math.min(1, progress.completed / progress.total) : 0;
    return 50 + Math.round(ratio * 25);
  }
  const ratio = progress.total > 0 ? Math.min(1, progress.completed / progress.total) : 0;
  return 75 + Math.round(ratio * 25);
}

function resolveErrorPhase(code: DeepseekImportErrorCode, lastPhase: ImportPhase): ImportPhase {
  if (code === 'invalid-link' || code === 'share-link' || code === 'expired-link') return 'link';
  if (code === 'download') return 'downloading';
  return lastPhase;
}

function computeFailedPercent(phase: ImportPhase, lastPercent: number | null): number {
  if (phase === 'link') return 0;
  if (phase === 'downloading') return 5;
  if (phase === 'reading') return 50;
  return Math.max(75, lastPercent ?? 75);
}

export function DeepseekImportScreen() {
  const { t } = useTranslation();
  return (
    <SettingsScrollPage
      gap="section"
      headerProps={{ title: t('settings.data.deepseek.title') }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
    >
      <ImportAction />
    </SettingsScrollPage>
  );
}

function ImportAction() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const importer = useBackendModule('deepseekImport');
  const { state: backupState } = useBackupState();
  const { isRunning: busy, run, cancel } = useAsyncAction();

  const [url, setUrl] = useState('');
  const [clipboardCandidate, setClipboardCandidate] = useState<string | null>(null);
  const [progress, setProgress] = useState<DeepseekImportProgress>();
  const [outcome, setOutcome] = useState<ImportOutcome>();
  const [guideValue, setGuideValue] = useState<string | null>(null);

  const linkInspection = useMemo(() => inspectLink(url), [url]);
  const linkError = linkInspection.status === 'invalid' ? linkInspection.code : undefined;
  const isSuccess = outcome?.kind === 'success';
  const isBackupBusy = backupState.phase !== 'idle';

  const applyUrlChange = useCallback((next: string) => {
    setUrl(next);
    setOutcome(undefined);
    if (next.trim()) setClipboardCandidate(null);
    const inspection = inspectLink(next);
    if (inspection.status === 'invalid' && inspection.code === 'share-link') {
      setGuideValue('guide');
    }
  }, []);

  const handleInputFocus = useCallback(() => {
    if (url.trim() || busy) return;
    void Clipboard.getStringAsync()
      .then((text) => {
        setClipboardCandidate(detectDeepseekExportUrlCandidate(text));
      })
      .catch(() => undefined);
  }, [busy, url]);

  const handlePasteCandidate = useCallback(() => {
    if (!clipboardCandidate) return;
    applyUrlChange(clipboardCandidate);
    setClipboardCandidate(null);
  }, [applyUrlChange, clipboardCandidate]);

  const importConversations = useCallback(async () => {
    const inspection = inspectLink(url);
    if (isBackupBusy || busy || inspection.status !== 'valid') return;
    await run(async ({ signal, isCurrent }) => {
      setOutcome(undefined);
      setProgress(undefined);
      let startedDownload = false;
      let lastPhase: ImportPhase = 'downloading';
      let lastPercent: number | null = null;
      try {
        const result = await importer.importFromUrl(url, {
          signal,
          onProgress: (value) => {
            if (!isCurrent()) return;
            lastPhase = value.phase;
            lastPercent = computeOverallPercent(value);
            if (!startedDownload && value.phase === 'downloading') {
              startedDownload = true;
              Keyboard.dismiss();
            }
            setProgress(value);
          },
        });
        if (!isCurrent()) return;
        setOutcome({ kind: 'success', result });
      } catch (error) {
        if (!isCurrent()) return;
        const code = error instanceof DeepseekImportError ? error.code : 'failed';
        const reasonCode = error instanceof DeepseekImportError ? error.reasonCode : undefined;
        const failedPhase = resolveErrorPhase(code, lastPhase);
        if (code === 'share-link') setGuideValue('guide');
        setOutcome({
          kind: 'error',
          code,
          reasonCode,
          phase: failedPhase,
          percent: computeFailedPercent(failedPhase, lastPercent),
        });
      } finally {
        if (isCurrent()) setProgress(undefined);
      }
    });
  }, [busy, importer, isBackupBusy, run, url]);

  const handleReset = useCallback(() => {
    setUrl('');
    setProgress(undefined);
    setOutcome(undefined);
    setClipboardCandidate(null);
  }, []);

  const handleOpenAgent = useCallback(() => {
    if (outcome?.kind !== 'success') return;
    router.replace(chatHref({ agentId: outcome.result.agentId, kind: 'draft' }));
  }, [outcome, router]);

  const showProgressPanel = busy || outcome !== undefined;
  const activePercent = busy
    ? computeOverallPercent(progress)
    : outcome?.kind === 'success'
      ? 100
      : outcome?.kind === 'error'
        ? outcome.percent
        : null;

  let activeLabel = t('settings.data.deepseek.reading');
  let activeDetail: string | undefined;
  let ringTone: ProgressRingTone = 'default';

  if (busy) {
    switch (progress?.phase) {
      case 'downloading': {
        const downloadPercent =
          progress.total && progress.total > 0
            ? Math.min(100, Math.floor((progress.completed / progress.total) * 100))
            : null;
        activeLabel =
          downloadPercent !== null
            ? t('settings.data.deepseek.downloadingProgress', {
                percent: downloadPercent.toLocaleString(i18n.language),
              })
            : t('settings.data.deepseek.downloading');
        break;
      }
      case 'importing':
        activeLabel = t('settings.data.deepseek.progress', {
          completed: progress.completed.toLocaleString(i18n.language),
          total: progress.total.toLocaleString(i18n.language),
        });
        break;
      default:
        activeLabel = t('settings.data.deepseek.reading');
        break;
    }
  } else if (outcome?.kind === 'success') {
    const { result } = outcome;
    const skippedTotal = result.skippedConversations + result.missingAttachments;
    const partial = skippedTotal > 0;
    ringTone = partial ? 'warning' : 'success';
    activeLabel = t(
      partial ? 'settings.data.deepseek.successPartial' : 'settings.data.deepseek.success',
      { sessions: result.sessions.toLocaleString(i18n.language) },
    );
    activeDetail = t(
      partial
        ? 'settings.data.deepseek.successPartialDetail'
        : 'settings.data.deepseek.successDetail',
      {
        sessions: result.sessions.toLocaleString(i18n.language),
        messages: result.messages.toLocaleString(i18n.language),
        ...(partial ? { skipped: skippedTotal.toLocaleString(i18n.language) } : {}),
      },
    );
  } else if (outcome?.kind === 'error') {
    ringTone = 'error';
    activeLabel = t(STEP_LABEL_KEYS[outcome.phase]);
  }

  const currentPhase: ImportPhase = busy
    ? (progress?.phase ?? 'downloading')
    : outcome?.kind === 'error'
      ? outcome.phase
      : outcome?.kind === 'success'
        ? 'importing'
        : 'link';

  const stepStatus = (step: ImportPhase): ProgressStepItem['status'] => {
    if (outcome?.kind === 'success') return 'done';
    if (outcome?.kind === 'error') {
      if (outcome.phase === step) return 'error';
      return PHASE_ORDER[step] < PHASE_ORDER[outcome.phase] ? 'done' : 'pending';
    }
    if (busy) {
      if (currentPhase === step) return 'active';
      return PHASE_ORDER[step] < PHASE_ORDER[currentPhase] ? 'done' : 'pending';
    }
    if (step === 'link') {
      if (linkInspection.status === 'valid') return 'done';
      if (linkInspection.status === 'invalid') return 'error';
    }
    return 'pending';
  };

  const downloadStepDetail = (() => {
    if (busy && progress?.phase === 'downloading' && progress.total && progress.total > 0) {
      return `${Math.min(100, Math.floor((progress.completed / progress.total) * 100)).toLocaleString(i18n.language)}%`;
    }
    return undefined;
  })();

  const readingStepDetail = (() => {
    if (busy && progress?.phase === 'reading' && progress.total > 0) {
      return `${Math.min(100, Math.floor((progress.completed / progress.total) * 100)).toLocaleString(i18n.language)}%`;
    }
    return undefined;
  })();

  const importingStepDetail = (() => {
    if (busy && progress?.phase === 'importing') {
      return `${progress.completed.toLocaleString(i18n.language)} / ${progress.total.toLocaleString(i18n.language)}`;
    }
    if (outcome?.kind === 'success') {
      return outcome.result.sessions.toLocaleString(i18n.language);
    }
    return undefined;
  })();

  const steps: ProgressStepItem[] = [
    {
      id: 'link',
      label: t(STEP_LABEL_KEYS.link),
      status: stepStatus('link'),
    },
    {
      id: 'download',
      label: t(STEP_LABEL_KEYS.downloading),
      detail: downloadStepDetail,
      status: stepStatus('downloading'),
    },
    {
      id: 'reading',
      label: t(STEP_LABEL_KEYS.reading),
      detail: readingStepDetail,
      status: stepStatus('reading'),
    },
    {
      id: 'importing',
      label: t(STEP_LABEL_KEYS.importing),
      detail: importingStepDetail,
      status: stepStatus('importing'),
    },
  ];

  const canStart = !busy && !isBackupBusy && linkInspection.status === 'valid';
  const errorText =
    outcome?.kind === 'error' ? t(errorMessageKey(outcome.code, outcome.reasonCode)) : undefined;

  return (
    <ContentStack gap="section">
      <ContentStack gap="item">
        <TextField
          disabled={busy || isBackupBusy || isSuccess}
          invalid={Boolean(linkError) && !busy}
        >
          <TextField.Label>{t('settings.data.deepseek.linkLabel')}</TextField.Label>
          <Input
            accessibilityLabel={t('settings.data.deepseek.linkLabel')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            onChangeText={applyUrlChange}
            onFocus={handleInputFocus}
            onSubmitEditing={() => void importConversations()}
            placeholder="https://…"
            returnKeyType="go"
            value={url}
          />
          <TextField.Error>
            {linkError && !busy ? t(ERROR_KEYS[linkError]) : undefined}
          </TextField.Error>
        </TextField>

        {!busy && !isSuccess && clipboardCandidate && !url.trim() ? (
          <Inline>
            <Button
              disabled={isBackupBusy}
              onPress={handlePasteCandidate}
              size="xs"
              variant="secondary"
            >
              {t('settings.data.deepseek.action.pasteLink')}
            </Button>
          </Inline>
        ) : null}

        {!busy && !outcome && linkInspection.status === 'valid' ? (
          <Typography.Caption tone="success">
            {t('settings.data.deepseek.linkReady')}
          </Typography.Caption>
        ) : null}

        {!busy && !isSuccess && outcome?.kind !== 'error' ? (
          <Button disabled={!canStart} onPress={() => void importConversations()} size="lg">
            {t('settings.data.deepseek.action.import')}
          </Button>
        ) : null}

        {busy ? (
          <ContentStack gap="compact">
            <Button onPress={cancel} size="lg" variant="secondary">
              {t('settings.data.deepseek.action.cancel')}
            </Button>
            <Typography.Caption align="center">
              {t('settings.data.deepseek.keepOpenHint')}
            </Typography.Caption>
          </ContentStack>
        ) : null}
      </ContentStack>

      {showProgressPanel ? (
        <ContentStack gap="group">
          {busy || isSuccess ? <ProgressBar label={activeLabel} percent={activePercent} /> : null}
          <ProgressRing
            detail={activeDetail}
            label={activeLabel}
            percent={activePercent}
            tone={ringTone}
          />
          <ProgressSteps steps={steps} />
        </ContentStack>
      ) : (
        <ProgressSteps steps={steps} />
      )}

      {outcome?.kind === 'error' && errorText ? (
        <RecoveryNotice
          actions={
            <Button
              disabled={!canStart}
              onPress={() => void importConversations()}
              size="sm"
              variant="secondary"
            >
              {t('settings.data.deepseek.action.retry')}
            </Button>
          }
          message={errorText}
          tone="error"
          variant="card"
        />
      ) : null}

      {isSuccess ? (
        <ActionRow>
          <Button onPress={handleReset} size="lg" variant="secondary">
            {t('settings.data.deepseek.action.importAnother')}
          </Button>
          <Button onPress={handleOpenAgent} size="lg">
            {t('settings.data.deepseek.action.openAgent')}
          </Button>
        </ActionRow>
      ) : null}

      <Accordion
        collapsible
        onValueChange={setGuideValue}
        type="single"
        value={guideValue}
        variant="inline"
      >
        <Accordion.Item value="guide">
          <Accordion.Trigger>{t('settings.data.deepseek.guide.title')}</Accordion.Trigger>
          <Accordion.Content>
            <ContentStack gap="compact">
              <Typography.Description>
                {`1. ${t('settings.data.deepseek.guide.step1')}`}
              </Typography.Description>
              <Typography.Description>
                {`2. ${t('settings.data.deepseek.guide.step2')}`}
              </Typography.Description>
              <Typography.Description>
                {`3. ${t('settings.data.deepseek.guide.step3')}`}
              </Typography.Description>
            </ContentStack>
          </Accordion.Content>
        </Accordion.Item>
      </Accordion>
    </ContentStack>
  );
}
