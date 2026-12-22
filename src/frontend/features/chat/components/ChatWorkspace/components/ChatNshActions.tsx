import {
  BottomSheet,
  type NshTranscriptToolbar,
  Section,
  SheetContent,
} from '@cherrystudio/ui/components';
import { memo, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import type { MessageListItem } from '@/frontend/components/Message';

import { buildMessageUsageSummaryDisplay, localMessageUsage } from '../utils/messageUsage';
import { useAssistantToolbar } from './AssistantMessageToolbar';
import { LocalMessageUsageDetail } from './MessageUsageDetail';
import { useUserToolbar } from './UserMessageToolbar';

type Binding = { toolbar: NshTranscriptToolbar; press: (action: string) => void };
export type BindToolbar = (id: string, binding?: Binding) => void;
type Props = { message: MessageListItem; bind: BindToolbar; showUsage: boolean };
type Action = NshTranscriptToolbar['buttons'][number] & { onPress: () => void };

/** Bind the current handlers locally. Only labels, artwork and state go to the reader. */
function useNativeToolbar(
  { message, bind }: Props,
  actions: Action[],
  usage?: NshTranscriptToolbar['usage'],
  openUsage?: () => void,
  translation?: boolean,
) {
  const id = message.id;
  useLayoutEffect(() => () => bind(id), [bind, id]);
  useLayoutEffect(() => {
    bind(id, {
      toolbar: {
        buttons: actions.map(({ id, icon, label, tone, disabled, busy }) => ({
          id,
          icon,
          label,
          tone,
          disabled,
          busy,
        })),
        usage,
        translation,
      },
      press(key) {
        if (key === 'usage' && usage) {
          openUsage?.();
          return;
        }
        const action = actions.find((item) => item.id === key);
        if (action && !action.disabled) action.onPress();
      },
    });
  });
}

export const ChatNshActions = memo(function ChatNshActions(props: Props) {
  return props.message.role === 'user' ? (
    <QuestionActions {...props} />
  ) : (
    <AnswerActions {...props} />
  );
});

function QuestionActions(props: Props) {
  const actions = useUserToolbar(props.message);
  useNativeToolbar(props, actions);
  return null;
}

function AnswerActions(props: Props) {
  const { message, showUsage } = props;
  const { t, i18n } = useTranslation();
  const [panel, setPanel] = useState<'menu' | 'usage'>();
  const toolbar = useAssistantToolbar(message);
  const usage = showUsage
    ? buildMessageUsageSummaryDisplay({
        ...localMessageUsage(message.stats),
        locale: i18n.resolvedLanguage ?? i18n.language,
        t,
      })
    : undefined;
  const openMenu = () => {
    Keyboard.dismiss();
    setPanel('menu');
  };
  const close = () => setPanel(undefined);
  useNativeToolbar(
    props,
    toolbar ? [...toolbar.pinned, { ...toolbar.more, onPress: openMenu }] : [],
    usage,
    () => setPanel('usage'),
    toolbar?.translation?.state.visible,
  );
  if (!toolbar) return null;

  return (
    <>
      {panel === 'usage' && usage ? (
        <LocalMessageUsageDetail message={message} onClose={close} />
      ) : null}
      {panel === 'menu' ? (
        <BottomSheet
          title={toolbar.more.label}
          open
          onClose={close}
          size="large"
          testID="chat-nsh-actions"
        >
          <SheetContent layout="options">
            <Section variant="plain">
              {toolbar.menuItems.map((item) => (
                <Section.Item
                  key={item.id}
                  label={item.label}
                  disabled={item.disabled}
                  destructive={item.destructive}
                  showChevron={false}
                  onPress={() => {
                    if (item.disabled) return;
                    close();
                    item.onPress();
                  }}
                />
              ))}
            </Section>
          </SheetContent>
        </BottomSheet>
      ) : null}
      {toolbar.picker}
    </>
  );
}
