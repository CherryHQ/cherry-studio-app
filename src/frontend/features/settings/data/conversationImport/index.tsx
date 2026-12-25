import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import DownloadIcon from '@cherrystudio/app-icons/icons/download';
import FolderOpenIcon from '@cherrystudio/app-icons/icons/folder-open';
import RotateCcwIcon from '@cherrystudio/app-icons/icons/rotate-ccw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  Accordion,
  Button,
  Glyph,
  Input,
  Profile,
  ProgressBar,
  RecoveryNotice,
  RingChart,
  type RingChartTone,
  TextField,
  Typography,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { CardContainer, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useState } from 'react';

import { RouteHeader } from '@/frontend/appShell/header';
import { FormPage } from '@/frontend/appShell/layout';
import { chatHref } from '@/frontend/appShell/navigation/chat/chatRoute';
import { AgentAvatar, ProviderBrandAvatar } from '@/frontend/components/Avatar';
import { readClipboard } from '@/frontend/hooks/useClipboard';
import { useI18n, type TextKey } from '@/frontend/i18n';
import {
  CONVERSATION_SOURCES,
  ConversationImportError,
  type ConversationImportErrorCode,
  type ConversationImportProgress,
  type ConversationImportSummary,
  type ConversationSource,
} from '@/shared/contracts/conversationImport';
import {
  detectDeepseekExportUrlCandidate,
  parseDeepseekExportUrl,
} from '@/shared/utils/deepseekExportUrl';

import { ImportSteps } from './ImportSteps';
import { useConversationImport } from './useConversationImport';

type LinkInspection =
  | { status: 'empty' }
  | { status: 'valid'; normalizedUrl: string }
  | { status: 'invalid'; code: 'invalid-link' | 'share-link' | 'expired-link' };

const ERROR_KEYS = {
  'mixed-sources': 'settings.data.conversationImport.mixed',
  manifest: 'settings.data.conversationImport.manifest',
  conflict: 'settings.data.conversationImport.conflict',
  invalid: 'settings.data.conversationImport.invalid',
  unsupported: 'settings.data.conversationImport.unsupported',
  empty: 'settings.data.conversationImport.error.empty',
  'too-large': 'settings.data.conversationImport.error.tooLarge',
  'disk-space': 'settings.data.conversationImport.error.diskSpace',
  busy: 'settings.data.conversationImport.error.busy',
  failed: 'settings.data.conversationImport.error.failed',
  'invalid-link': 'settings.data.deepseek.error.invalidLink',
  'share-link': 'settings.data.deepseek.error.shareLink',
  'expired-link': 'settings.data.deepseek.error.expiredLink',
  download: 'settings.data.deepseek.error.download',
} as const satisfies Record<ConversationImportErrorCode, TextKey>;

function inspectLink(raw: string): LinkInspection {
  if (!raw.trim()) return { status: 'empty' };
  try {
    return { status: 'valid', normalizedUrl: parseDeepseekExportUrl(raw) };
  } catch (error) {
    const code = error instanceof ConversationImportError ? error.code : 'invalid-link';
    if (code === 'share-link' || code === 'expired-link') {
      return { status: 'invalid', code };
    }
    return { status: 'invalid', code: 'invalid-link' };
  }
}

function errorMessageKey(
  code: ConversationImportErrorCode,
  reasonCode?: ConversationImportError['reasonCode'],
): TextKey {
  if (code === 'download' && reasonCode === 'rate-limited') {
    return 'settings.data.deepseek.error.rateLimited';
  }
  if (code === 'invalid' && reasonCode === 'schema-invalid') {
    return ERROR_KEYS.unsupported;
  }
  return ERROR_KEYS[code];
}

function percent(progress: ConversationImportProgress | undefined, files: boolean) {
  if (!progress?.total) return null;
  const ratio = Math.min(1, progress.completed / progress.total);
  switch (progress.phase) {
    case 'downloading':
      return 5 + Math.round(ratio * 45);
    case 'reading':
      return files ? Math.round(ratio * 35) : 50 + Math.round(ratio * 15);
    case 'checking':
      return files ? 35 + Math.round(ratio * 25) : 65 + Math.round(ratio * 10);
    case 'importing':
      return Math.min(99, files ? 60 + Math.round(ratio * 40) : 75 + Math.round(ratio * 25));
  }
}

const warningKeys = {
  skippedConversations: 'settings.data.conversationImport.skipped',
  oversizedConversations: 'settings.data.conversationImport.oversized',
  conflictingConversations: 'settings.data.conversationImport.conflicts',
  duplicateConversations: 'settings.data.conversationImport.duplicates',
  missingAttachments: 'settings.data.conversationImport.missing',
  omittedParts: 'settings.data.conversationImport.omitted',
  unreadableFiles: 'settings.data.conversationImport.unreadable',
} as const;

function ImportSummary({
  summary,
  preview = false,
}: {
  summary: Readonly<ConversationImportSummary>;
  preview?: boolean;
}) {
  const { t, format } = useI18n();
  return (
    <ContentStack gap="tight" align="center">
      {preview ? (
        <Typography.Body emphasis="strong">
          {t('settings.data.conversationImport.selected', {
            source: CONVERSATION_SOURCES[summary.source],
            files: format.number(summary.files),
          })}
        </Typography.Body>
      ) : null}
      <Typography.Compact align="center" format="numeric">
        {t('settings.data.conversationImport.successDetail', {
          sessions: format.number(summary.sessions),
          messages: format.number(summary.messages),
        })}
      </Typography.Compact>
      {(Object.keys(warningKeys) as (keyof typeof warningKeys)[]).map((key) =>
        summary[key] > 0 ? (
          <Typography.Caption key={key} align="center" tone="warning">
            {t(warningKeys[key], { number: format.number(summary[key]) })}
          </Typography.Caption>
        ) : null,
      )}
    </ContentStack>
  );
}

export function ConversationImportScreen({
  source: initialSource,
}: {
  source: ConversationSource;
}) {
  const { t, format } = useI18n();
  const router = useRouter();
  const action = useConversationImport(initialSource);
  const { source, progress, preview, outcome, busy, disabled, fromFiles } = action;
  const [url, setUrl] = useState('');
  const [guideValue, setGuideValue] = useState<string | null>(null);
  const name = CONVERSATION_SOURCES[source];
  const linkInspection = inspectLink(url);
  const linkError = linkInspection.status === 'invalid' ? linkInspection.code : undefined;
  const result = outcome?.kind === 'success' ? outcome.result : undefined;
  const error = outcome?.kind === 'error' ? outcome.error : undefined;
  const mismatch = preview && preview.source !== source;
  const showLink = !fromFiles && !busy && !result;
  const canStart =
    !disabled && (fromFiles ? !!preview && !mismatch : linkInspection.status === 'valid');
  const applyUrlChange = (next: string) => {
    setUrl(next);
    action.dismissError();
    const inspection = inspectLink(next);
    if (inspection.status === 'invalid' && inspection.code === 'share-link') setGuideValue('guide');
  };
  const handleClear = () => applyUrlChange('');
  const handlePasteLink = () => {
    if (disabled) return;
    haptics.selection();
    void readClipboard()
      .then((text) => applyUrlChange(detectDeepseekExportUrlCandidate(text) ?? text.trim()))
      .catch(() => undefined);
  };
  const start = () => {
    if (canStart)
      action.start(linkInspection.status === 'valid' ? linkInspection.normalizedUrl : '');
  };
  const activePercent = result ? 100 : percent(progress, fromFiles);
  const partial =
    result && Object.keys(warningKeys).some((key) => result[key as keyof typeof warningKeys] > 0);
  const ringTone: RingChartTone = error
    ? 'error'
    : result
      ? partial
        ? 'warning'
        : 'success'
      : 'primary';
  const stepPercent =
    progress?.total && (progress.phase === 'downloading' || progress.phase === 'reading')
      ? format.percent(Math.min(100, Math.floor((progress.completed / progress.total) * 100)) / 100)
      : undefined;
  const ringLabel = result
    ? t('settings.data.conversationImport.success', { source: name })
    : error
      ? t('settings.data.conversationImport.failed')
      : progress?.phase === 'downloading'
        ? stepPercent
          ? t('settings.data.deepseek.downloadingProgress', { percent: stepPercent })
          : t('settings.data.deepseek.downloading')
        : progress?.phase === 'importing'
          ? t('settings.data.conversationImport.progress', {
              completed: format.number(progress.completed),
              total: format.number(progress.total),
            })
          : progress?.phase === 'checking'
            ? t('settings.data.conversationImport.check')
            : t('settings.data.conversationImport.reading');

  const selectFiles = (
    <Button
      icon={<FolderOpenIcon />}
      disabled={disabled}
      onPress={action.selectFiles}
      shape="pill"
      size="lg"
      variant={preview || !fromFiles ? 'secondary' : 'default'}
      testID="conversation-import-files"
    >
      {t('settings.data.conversationImport.choose')}
    </Button>
  );
  const footer = (
    <ContentStack gap="compact">
      {result ? (
        <>
          <Button
            icon={<SparklesIcon />}
            shape="pill"
            size="lg"
            onPress={() => router.replace(chatHref({ agentId: result.agentId, kind: 'draft' }))}
          >
            {t('settings.data.conversationImport.action.openAgent', { source: name })}
          </Button>
          <Button
            shape="pill"
            size="lg"
            variant="secondary"
            onPress={() => {
              setUrl('');
              action.reset();
              setGuideValue(null);
            }}
          >
            {t('settings.data.conversationImport.action.importAnother')}
          </Button>
        </>
      ) : busy ? (
        <>
          <Typography.Caption align="center" tone="muted">
            {t('settings.data.conversationImport.keepOpenHint')}
          </Typography.Caption>
          <Button shape="pill" size="lg" variant="secondary" onPress={action.cancel}>
            {t('settings.data.conversationImport.action.cancel')}
          </Button>
        </>
      ) : (
        <>
          {preview && mismatch ? (
            <Button shape="pill" size="lg" disabled={disabled} onPress={action.acceptSource}>
              {t('settings.data.conversationImport.switch', {
                source: CONVERSATION_SOURCES[preview.source],
              })}
            </Button>
          ) : !fromFiles || preview ? (
            <Button
              shape="pill"
              size="lg"
              disabled={!canStart}
              onPress={start}
              icon={error ? <RotateCcwIcon /> : <DownloadIcon />}
              testID="conversation-import-start"
            >
              {preview
                ? t('settings.data.conversationImport.confirm', {
                    sessions: format.number(preview.sessions),
                  })
                : error
                  ? t('settings.data.conversationImport.action.retry')
                  : t('settings.data.conversationImport.action.import')}
            </Button>
          ) : null}
          {selectFiles}
          {fromFiles && source === 'deepseek' ? (
            <Button disabled={disabled} onPress={action.useLink} variant="ghost">
              {t('settings.data.deepseek.linkLabel')}
            </Button>
          ) : null}
        </>
      )}
    </ContentStack>
  );
  return (
    <FormPage
      footer={footer}
      header={<RouteHeader title={t('settings.data.conversationImport.title', { source: name })} />}
      layout="column"
      testID={`${source}-import-screen`}
    >
      <ContentStack gap="section">
        {!busy && !outcome ? (
          <ContentStack align="center" gap="item">
            {source === 'deepseek' ? (
              <AgentAvatar avatar="builtin:deepseek" name={name} variant="detail" />
            ) : (
              <ProviderBrandAvatar
                providerId={source === 'chatgpt' ? 'openai' : 'anthropic'}
                providerName={name}
                size={Profile.avatarSize}
              />
            )}
            {fromFiles && !preview ? (
              <Typography.Body align="center">
                {t('settings.data.conversationImport.hint')}
              </Typography.Body>
            ) : null}
          </ContentStack>
        ) : null}
        {preview ? (
          <CardContainer bordered>
            <ContentStack gap="item">
              <ImportSummary summary={preview} preview />
              <Typography.Description>
                {mismatch
                  ? t('settings.data.conversationImport.mismatch', {
                      source: CONVERSATION_SOURCES[preview.source],
                    })
                  : t('settings.data.conversationImport.newAgent', { source: name })}
              </Typography.Description>
            </ContentStack>
          </CardContainer>
        ) : null}

        {showLink ? (
          <CardContainer bordered testID="deepseek-import-link">
            <ContentStack gap="item">
              <TextField disabled={disabled} invalid={Boolean(linkError)}>
                <TextField.Label>{t('settings.data.deepseek.linkLabel')}</TextField.Label>
                <Input
                  accessibilityLabel={t('settings.data.deepseek.linkLabel')}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  onChangeText={applyUrlChange}
                  onSubmitEditing={start}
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
                    disabled={disabled}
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
                    {linkInspection.status === 'valid' && !error ? (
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
                      disabled={disabled}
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

        {busy || result || error ? (
          <CardContainer bordered padding="lg" testID={`${source}-import-progress`}>
            <ContentStack gap="panel">
              {busy || result ? <ProgressBar label={ringLabel} percent={activePercent} /> : null}

              <ContentStack align="center" gap="item">
                <RingChart
                  accessibilityLabel={ringLabel}
                  percent={activePercent}
                  size="lg"
                  tone={ringTone}
                >
                  {ringTone === 'success' ? (
                    <Glyph icon={CheckIcon} size="preview" tone="success" />
                  ) : ringTone === 'warning' ? (
                    <Glyph icon={CircleAlertIcon} size="preview" tone="warning" />
                  ) : ringTone === 'error' ? (
                    <Glyph icon={CircleAlertIcon} size="preview" tone="error" />
                  ) : activePercent !== null ? (
                    <Typography.SectionTitle format="numeric">
                      {format.percent(activePercent / 100)}
                    </Typography.SectionTitle>
                  ) : null}
                </RingChart>
                <ContentStack align="center" gap="tight">
                  <Typography.Body align="center" emphasis="strong">
                    {ringLabel}
                  </Typography.Body>

                  {result ? <ImportSummary summary={result} /> : null}
                </ContentStack>
              </ContentStack>
              <ImportSteps
                fromFiles={fromFiles}
                progress={progress}
                stepPercent={stepPercent}
                failed={!!error}
                completed={result?.sessions}
              />
              {error ? (
                <RecoveryNotice
                  message={t(errorMessageKey(error.code, error.reasonCode))}
                  variant="error"
                />
              ) : null}
            </ContentStack>
          </CardContainer>
        ) : null}
        {!busy && !result && !preview ? (
          <Accordion
            collapsible
            onValueChange={setGuideValue}
            testID={`${source}-import-guide`}
            type="single"
            value={guideValue}
            variant="pills"
          >
            <Accordion.Item value="guide">
              <Accordion.Trigger>
                {source === 'deepseek'
                  ? t('settings.data.deepseek.guide.title')
                  : t('settings.data.conversationImport.guide', { source: name })}
              </Accordion.Trigger>
              <Accordion.Content>
                {source !== 'deepseek' ? (
                  <Typography.Description>
                    {source === 'chatgpt'
                      ? t('settings.data.conversationImport.chatgptGuide')
                      : t('settings.data.conversationImport.claudeGuide')}
                  </Typography.Description>
                ) : (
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
                )}
              </Accordion.Content>
            </Accordion.Item>
          </Accordion>
        ) : null}
      </ContentStack>
    </FormPage>
  );
}
