import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import {
  AnchoredInfoPopover,
  Button,
  Composer,
  type InfoPopoverAnchor,
  useToast,
  Typography,
} from '@cherrystudio/ui/components';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, type ViewInstance } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { AgentProtocolError, type AgentSessionSnapshot } from '@/shared/contracts/agent';

import { type ContextUsage, formatContextUsagePercent } from '../utils/contextUsage';
import { ContextUsageProgress } from './ContextUsageProgress';

type CompactContext = () => Promise<'compacted' | 'unchanged' | 'unavailable'>;

const capacityFormatters = new Map<string, Intl.NumberFormat>();

function getCapacityFormatter(language: string): Intl.NumberFormat {
  let formatter = capacityFormatters.get(language);
  if (!formatter) {
    formatter = new Intl.NumberFormat(language);
    capacityFormatters.set(language, formatter);
  }
  return formatter;
}

export function ContextUsageRing({
  usage,
  testID,
  contextStatus,
  onCompact,
  compactDisabled,
}: {
  usage: ContextUsage;
  testID: string;
  contextStatus?: AgentSessionSnapshot['contextStatus'];
  onCompact?: CompactContext;
  compactDisabled?: boolean;
}) {
  const { ratio } = usage;
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const percent =
    ratio === undefined
      ? t('chat.messageUsage.unavailable')
      : formatContextUsagePercent(ratio, language, usage.estimated);
  const usageLabel =
    ratio === undefined
      ? t('chat.contextUsage.accessibilityUnavailable')
      : t('chat.contextUsage.accessibilityLabel', { percent });
  const failure = contextStatus === 'compaction-failed' ? t('chat.compaction.failed') : undefined;
  const targetRef = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<InfoPopoverAnchor>();
  const close = useCallback(() => setAnchor(undefined), []);
  return (
    <View collapsable={false} ref={targetRef}>
      <Composer.Action
        accessibilityLabel={failure ? `${failure}\n${usageLabel}` : usageLabel}
        className="bg-transparent"
        onPress={() => {
          const target = targetRef.current;
          target?.measureInWindow((pageX, pageY, width, height) => {
            if (targetRef.current === target) setAnchor({ pageX, pageY, width, height });
          });
        }}
        testID={testID}
      >
        {failure ? (
          <CircleAlertIcon accessible={false} size={18} className="text-error" />
        ) : (
          <ContextUsageArc usage={usage} />
        )}
      </Composer.Action>
      <AnchoredInfoPopover
        anchor={anchor}
        caption={failure}
        footer={
          onCompact ? (
            <ContextCompactionButton
              onCompact={onCompact}
              disabled={compactDisabled || contextStatus === 'compacting'}
              label={t(failure ? 'common.retry' : 'chat.compaction.action')}
              onDone={close}
            />
          ) : undefined
        }
        onClose={close}
        placement="above"
        text={t('chat.contextUsage.summary', {
          percent,
          capacity: getCapacityFormatter(language).format(usage.capacity),
        })}
        testID="chat-context-usage-popover"
        width={272}
      >
        <ContextUsageProgress usage={usage} />
        {failure ? <Typography.Caption tone="error">{failure}</Typography.Caption> : null}
      </AnchoredInfoPopover>
    </View>
  );
}

function ContextUsageArc({ usage: { arcRatio, severity } }: { usage: ContextUsage }) {
  const [track, normal, warning, error] = useThemeColor([
    'muted-foreground',
    'foreground',
    'warning',
    'error',
  ]);
  const circumference = 2 * Math.PI * 7.5;
  const color = severity === 'warning' ? warning : severity === 'error' ? error : normal;
  return (
    <Svg width={18} height={18} viewBox="0 0 20 20">
      <Circle cx={10} cy={10} r={7.5} stroke={track} strokeWidth={2} fill="none" opacity={0.28} />
      {arcRatio !== undefined ? (
        <Circle
          cx={10}
          cy={10}
          r={7.5}
          stroke={color}
          strokeWidth={2}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - arcRatio)}
          rotation={-90}
          origin="10, 10"
        />
      ) : null}
    </Svg>
  );
}

function ContextCompactionButton({
  onCompact,
  disabled,
  label,
  onDone,
}: {
  onCompact: CompactContext;
  disabled?: boolean;
  label: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [compacting, setCompacting] = useState(false);

  async function compact() {
    if (compacting || disabled) return;
    setCompacting(true);
    try {
      const result = await onCompact();
      if (result === 'compacted') {
        onDone();
        toast.show({ label: t('chat.compaction.compacted_plain'), variant: 'success' });
      } else if (result === 'unchanged') {
        toast.show({ label: t('chat.compaction.unchanged') });
      } else {
        toast.show({ label: t('chat.compaction.unavailable'), variant: 'danger' });
      }
    } catch (error) {
      let messageKey = 'chat.compaction.failed';
      if (error instanceof AgentProtocolError) {
        if (error.view.code === 'CANCELLED') return;
        if (error.view.code === 'SESSION_BUSY') {
          toast.show({ label: t('chat.compaction.unavailable') });
          return;
        }
        const reason = error.view.failure?.reasonCode;
        if (reason !== 'unknown') messageKey = aiFailureReasonTitleKey(reason) ?? messageKey;
      }
      toast.show({ label: t(messageKey), variant: 'danger' });
    } finally {
      setCompacting(false);
    }
  }

  return (
    <Button
      disabled={disabled}
      loading={compacting}
      onPress={() => void compact()}
      size="sm"
      testID="chat-compact-context"
      variant="secondary"
    >
      <Button.Label>{label}</Button.Label>
    </Button>
  );
}
