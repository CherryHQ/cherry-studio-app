import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import CircleCheckIcon from '@cherrystudio/app-icons/icons/circle-check';
import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  Accordion,
  ActivityDot,
  Badge,
  Button,
  Glyph,
  Input,
  ProgressBar,
  RecoveryNotice,
  RingChart,
  type RingChartTone,
  Spinner,
  TextField,
  Typography,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { RouteHeader } from '@/frontend/appShell/header';
import { FormPage } from '@/frontend/appShell/layout';
import { chatHref } from '@/frontend/appShell/navigation/chat/chatRoute';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { useBackendModule } from '@/frontend/data/BackendProvider';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useBackupState } from '@/frontend/hooks/useBackupState';
import { readClipboard } from '@/frontend/hooks/useClipboard';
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

type ImportPhase = 'link' | 'downloading' | 'reading' | 'importing';
type StepStatus = 'pending' | 'active' | 'done' | 'error';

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
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const importer = useBackendModule('deepseekImport');
  const { state: backupState } = useBackupState();
  const { isRunning: busy, run, cancel } = useAsyncAction();

  const [url, setUrl] = useState('');
  const [progress, setProgress] = useState<DeepseekImportProgress>();
  const [outcome, setOutcome] = useState<ImportOutcome>();
  const [guideValue, setGuideValue] = useState<string | null>(null);

  const linkInspection = useMemo(() => inspectLink(url), [url]);
  const linkError = linkInspection.status === 'invalid' ? linkInspection.code : undefined;
  const isSuccess = outcome?.kind === 'success';
  const isError = outcome?.kind === 'error';
  const isBackupBusy = backupState.phase !== 'idle';

  const applyUrlChange = useCallback((next: string) => {
    setUrl(next);
    setOutcome(undefined);
    const inspection = inspectLink(next);
    if (inspection.status === 'invalid' && inspection.code === 'share-link') {
      setGuideValue('guide');
    }
  }, []);

  const handlePasteLink = useCallback(() => {
    if (busy || isBackupBusy) return;
    haptics.selection();
    void readClipboard()
      .then((text) => {
        const value = detectDeepseekExportUrlCandidate(text) ?? text.trim();
        if (value) {
          applyUrlChange(value);
        }
      })
      .catch(() => undefined);
  }, [applyUrlChange, busy, isBackupBusy]);

  const handleClear = useCallback(() => {
    setUrl('');
    setOutcome(undefined);
  }, []);

  const handleGuideChange = useCallback((value: string | null) => {
    setGuideValue(value);
  }, []);

  const importConversations = useCallback(async () => {
    const inspection = inspectLink(url);
    if (isBackupBusy || busy || inspection.status !== 'valid') return;
    Keyboard.dismiss();
    await run(async ({ signal, isCurrent }) => {
      setOutcome(undefined);
      setProgress(undefined);
      let lastPhase: ImportPhase = 'downloading';
      let lastPercent: number | null = null;
      try {
        const result = await importer.importFromUrl(url, {
          signal,
          onProgress: (value) => {
            if (!isCurrent()) return;
            lastPhase = value.phase;
            lastPercent = computeOverallPercent(value);
            setProgress(value);
          },
        });
        if (!isCurrent()) return;
        haptics.success();
        setOutcome({ kind: 'success', result });
      } catch (error) {
        if (!isCurrent()) return;
        const code = error instanceof DeepseekImportError ? error.code : 'failed';
        const reasonCode = error instanceof DeepseekImportError ? error.reasonCode : undefined;
        const failedPhase = resolveErrorPhase(code, lastPhase);
        if (code === 'share-link') setGuideValue('guide');
        haptics.error();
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
  }, []);

  const handleOpenAgent = useCallback(() => {
    if (outcome?.kind !== 'success') return;
    router.replace(chatHref({ agentId: outcome.result.agentId, kind: 'draft' }));
  }, [outcome, router]);

  const activePercent = busy
    ? computeOverallPercent(progress)
    : outcome?.kind === 'success'
      ? 100
      : outcome?.kind === 'error'
        ? outcome.percent
        : null;

  let ringLabel = t('settings.data.deepseek.reading');
  let ringDetail: string | undefined;
  let ringTone: RingChartTone = 'primary';

  if (busy) {
    switch (progress?.phase) {
      case 'downloading': {
        const downloadPercent =
          progress.total && progress.total > 0
            ? Math.min(100, Math.floor((progress.completed / progress.total) * 100))
            : null;
        ringLabel =
          downloadPercent !== null
            ? t('settings.data.deepseek.downloadingProgress', {
                percent: downloadPercent.toLocaleString(i18n.language),
              })
            : t('settings.data.deepseek.downloading');
        break;
      }
      case 'importing':
        ringLabel = t('settings.data.deepseek.progress', {
          completed: progress.completed.toLocaleString(i18n.language),
          total: progress.total.toLocaleString(i18n.language),
        });
        break;
      default:
        ringLabel = t('settings.data.deepseek.reading');
        break;
    }
  } else if (outcome?.kind === 'success') {
    const { result } = outcome;
    const skippedTotal = result.skippedConversations + result.missingAttachments;
    const partial = skippedTotal > 0;
    ringTone = partial ? 'warning' : 'success';
    ringLabel = t(
      partial ? 'settings.data.deepseek.successPartial' : 'settings.data.deepseek.success',
      { sessions: result.sessions.toLocaleString(i18n.language) },
    );
    ringDetail = t(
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
    ringLabel = t(STEP_LABEL_KEYS[outcome.phase]);
  }

  const currentPhase: ImportPhase = busy
    ? (progress?.phase ?? 'downloading')
    : outcome?.kind === 'error'
      ? outcome.phase
      : outcome?.kind === 'success'
        ? 'importing'
        : 'link';

  const stepStatus = (step: ImportPhase): StepStatus => {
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

  const steps: { id: ImportPhase; label: string; detail?: string; status: StepStatus }[] = [
    { id: 'link', label: t(STEP_LABEL_KEYS.link), status: stepStatus('link') },
    {
      id: 'downloading',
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

  const ringCenter =
    ringTone === 'success' ? (
      <Glyph icon={CheckIcon} size="preview" tone="success" />
    ) : ringTone === 'warning' ? (
      <Glyph icon={CircleAlertIcon} size="preview" tone="warning" />
    ) : ringTone === 'error' ? (
      <Glyph icon={CircleAlertIcon} size="preview" tone="error" />
    ) : activePercent !== null ? (
      <Typography.SectionTitle format="numeric">{`${activePercent}%`}</Typography.SectionTitle>
    ) : null;

  const footer = isSuccess ? (
    <ContentStack gap="compact">
      <Button icon={<SparklesIcon />} onPress={handleOpenAgent} shape="pill" size="lg">
        {t('settings.data.deepseek.action.openAgent')}
      </Button>
      <Button onPress={handleReset} shape="pill" size="lg" variant="secondary">
        {t('settings.data.deepseek.action.importAnother')}
      </Button>
    </ContentStack>
  ) : busy ? (
    <ContentStack gap="compact">
      <Typography.Caption align="center" tone="muted">
        {t('settings.data.deepseek.keepOpenHint')}
      </Typography.Caption>
      <Button onPress={cancel} shape="pill" size="lg" variant="secondary">
        {t('settings.data.deepseek.action.cancel')}
      </Button>
    </ContentStack>
  ) : isError ? (
    <Button
      disabled={!canStart}
      icon={<RotateCcwIcon />}
      onPress={() => void importConversations()}
      shape="pill"
      size="lg"
    >
      {t('settings.data.deepseek.action.retry')}
    </Button>
  ) : (
    <Button
      disabled={!canStart}
      icon={<DownloadIcon />}
      onPress={() => void importConversations()}
      shape="pill"
      size="lg"
    >
      {t('settings.data.deepseek.action.import')}
    </Button>
  );

  return (
    <FormPage
      footer={footer}
      header={<RouteHeader title={t('settings.data.deepseek.title')} />}
      layout="column"
      testID="deepseek-import-screen"
    >
      <ContentStack gap="section">
        {!busy && !outcome ? (
          <ContentStack align="center">
            <AgentAvatar avatar="builtin:deepseek" name="DeepSeek" variant="detail" />
          </ContentStack>
        ) : null}

        {!busy && !isSuccess ? (
          <CardContainer bordered testID="deepseek-import-link">
            <ContentStack gap="item">
              <TextField disabled={isBackupBusy} invalid={Boolean(linkError)}>
                <TextField.Label>{t('settings.data.deepseek.linkLabel')}</TextField.Label>
                <Input
                  accessibilityLabel={t('settings.data.deepseek.linkLabel')}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  onChangeText={applyUrlChange}
                  onSubmitEditing={() => void importConversations()}
                  placeholder="https://…"
                  returnKeyType="go"
                  testID="deepseek-import-link-input"
                  value={url}
                />
                <TextField.Error>
                  {linkError ? t(ERROR_KEYS[linkError]) : undefined}
                </TextField.Error>
              </TextField>

              <Inline gap="compact" justify="between">
                {url.trim().length === 0 ? (
                  <Button
                    disabled={isBackupBusy}
                    onPress={handlePasteLink}
                    shape="pill"
                    size="xs"
                    testID="deepseek-import-link-paste"
                    variant="secondary"
                  >
                    {t('settings.data.deepseek.action.pasteLink')}
                  </Button>
                ) : (
                  <>
                    {linkInspection.status === 'valid' && !isError ? (
                      <Inline gap="snug" size="remaining">
                        <Glyph icon={CheckIcon} size="caption" tone="success" />
                        <Typography.Caption tone="success">
                          {t('settings.data.deepseek.linkReady')}
                        </Typography.Caption>
                      </Inline>
                    ) : (
                      <ContentStack size="remaining" />
                    )}
                    <Button
                      disabled={isBackupBusy}
                      onPress={handleClear}
                      size="xs"
                      testID="deepseek-import-link-clear"
                      variant="ghost"
                    >
                      {t('common.clear')}
                    </Button>
                  </>
                )}
              </Inline>
            </ContentStack>
          </CardContainer>
        ) : null}

        {busy || isSuccess || isError ? (
          <CardContainer bordered padding="lg" testID="deepseek-import-progress">
            <ContentStack gap="panel">
              {busy || isSuccess ? <ProgressBar label={ringLabel} percent={activePercent} /> : null}

              <ContentStack align="center" gap="item">
                <RingChart
                  accessibilityLabel={ringLabel}
                  percent={activePercent}
                  size="lg"
                  tone={ringTone}
                >
                  {ringCenter}
                </RingChart>
                <ContentStack align="center" gap="tight">
                  <Typography.Body align="center" emphasis="strong">
                    {ringLabel}
                  </Typography.Body>
                  {ringDetail ? (
                    <Typography.Caption align="center" format="numeric">
                      {ringDetail}
                    </Typography.Caption>
                  ) : null}
                </ContentStack>
              </ContentStack>

              <ContentStack gap="item">
                {steps.map((step) => (
                  <Inline key={step.id} gap="item">
                    <Badge.Slot>
                      {step.status === 'done' ? (
                        <Glyph icon={CircleCheckIcon} size="inline" tone="success" />
                      ) : step.status === 'active' ? (
                        <Spinner size="sm" />
                      ) : step.status === 'error' ? (
                        <Glyph icon={CircleAlertIcon} size="inline" tone="error" />
                      ) : (
                        <ActivityDot tone="muted" />
                      )}
                    </Badge.Slot>
                    <Typography.Compact
                      emphasis={
                        step.status === 'active' || step.status === 'error' ? 'medium' : undefined
                      }
                      fit="remaining"
                      tone={
                        step.status === 'pending'
                          ? 'muted'
                          : step.status === 'error'
                            ? 'error'
                            : 'default'
                      }
                    >
                      {step.label}
                    </Typography.Compact>
                    {step.detail ? (
                      <Typography.Caption
                        fit="shrink"
                        format="numeric"
                        tone={step.status === 'error' ? 'error' : 'muted'}
                      >
                        {step.detail}
                      </Typography.Caption>
                    ) : null}
                  </Inline>
                ))}
              </ContentStack>

              {isError && errorText ? <RecoveryNotice message={errorText} variant="error" /> : null}
            </ContentStack>
          </CardContainer>
        ) : null}

        {!busy && !isSuccess ? (
          <Accordion
            collapsible
            onValueChange={handleGuideChange}
            testID="deepseek-import-guide"
            type="single"
            value={guideValue}
            variant="pills"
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
        ) : null}
      </ContentStack>
    </FormPage>
  );
}
