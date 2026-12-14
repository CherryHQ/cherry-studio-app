import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import { useToast, Picker, Spinner, Glyph } from '@cherrystudio/ui/components';
import { type RefObject, useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ViewInstance } from 'react-native';

import { useComposerPickerSession } from '@/frontend/components/Composer';
import { useMcpAppConversation } from '@/frontend/components/McpApp';
import { addMcpContentToDraft } from '@/frontend/components/McpContent';
import { useBackendModule } from '@/frontend/data';

import {
  type QuestionFormAnswer,
  type QuestionFormQuestion,
  UserQuestionSheet,
} from '../../UserQuestionSheet';
import type { ChatInputMcpPrompt } from '../utils/chatInputMcpPrompts';
import { ComposerPickerSheet } from './ComposerPickerSheet';

type PromptSelection = {
  id: number;
  agentId: string;
  choice: ChatInputMcpPrompt;
  controller: AbortController;
};

function promptKey(choice: ChatInputMcpPrompt): string {
  return `${choice.serverId}:${choice.prompt.key}`;
}

/** Resolves MCP prompt content; argument requests cover the list without losing its state. */
export function ChatInputPromptSheet({
  agentId,
  allowAttachments = true,
  onClose,
  onClosed,
  onSelect,
  open,
  prompts,
  returnFocusRef,
}: {
  agentId?: string;
  allowAttachments?: boolean;
  onClose(): void;
  onClosed?: () => void;
  onSelect(): void;
  open: boolean;
  prompts: readonly ChatInputMcpPrompt[];
  returnFocusRef?: RefObject<ViewInstance | null>;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const mcp = useBackendModule('mcp');
  const files = useBackendModule('file');
  const conversation = useMcpAppConversation();
  const selected = useRef<PromptSelection | undefined>(undefined);
  const nextSelectionId = useRef(0);
  const [argumentRequest, setArgumentRequest] = useState<PromptSelection>();
  const [isArgumentSheetOpen, setIsArgumentSheetOpen] = useState(false);
  const argumentIsPresented = useRef(false);
  const listIsClosed = useRef(false);
  // A prompt without parameters resolves while the menu stays open, so its row shows progress.
  const [loading, setLoading] = useState<PromptSelection>();
  const cancelSelection = useCallback(() => {
    selected.current?.controller.abort();
    selected.current = undefined;
    setLoading(undefined);
    setIsArgumentSheetOpen(false);
  }, []);

  useComposerPickerSession({
    open,
    scope: agentId,
    onScopeEnd: cancelSelection,
    onShow: () => {
      listIsClosed.current = false;
    },
    onHide: () => {
      selected.current?.controller.abort();
      selected.current = undefined;
    },
  });
  const close = useCallback(() => {
    cancelSelection();
    onClose();
  }, [cancelSelection, onClose]);

  function select(choice: ChatInputMcpPrompt) {
    if (
      !open ||
      !agentId ||
      (selected.current && promptKey(selected.current.choice) === promptKey(choice))
    )
      return;
    // A different choice supersedes the one still resolving.
    selected.current?.controller.abort();
    const selection: PromptSelection = {
      id: nextSelectionId.current++,
      agentId,
      choice,
      controller: new AbortController(),
    };
    selected.current = selection;
    if (choice.prompt.arguments.length > 0) {
      setLoading(undefined);
      setArgumentRequest(selection);
      argumentIsPresented.current = true;
      setIsArgumentSheetOpen(true);
      return;
    }
    setLoading(selection);
    void apply(selection, {})
      .then(() => {
        if (!selection.controller.signal.aborted) onSelect();
      })
      .catch(() => failed(selection))
      .finally(() => setLoading((current) => (current === selection ? undefined : current)));
  }

  function failed(selection: PromptSelection) {
    if (!selection.controller.signal.aborted)
      toast.show({ label: t('mcp.content.failed'), variant: 'danger' });
    if (selected.current === selection) selected.current = undefined;
  }

  async function apply(selection: PromptSelection, args: Record<string, string>) {
    const { agentId: selectedAgentId, choice, controller } = selection;
    controller.signal.throwIfAborted();
    const content = await mcp.readPrompt(
      selectedAgentId,
      choice.serverId,
      choice.prompt.key,
      args,
      controller.signal,
    );
    controller.signal.throwIfAborted();
    if (!conversation) throw new Error('The composer is unavailable.');
    if (!allowAttachments && content.files.length > 0) {
      throw new Error('Attachments are disabled while editing.');
    }
    await addMcpContentToDraft(content, files, conversation, controller.signal);
    if (selected.current === selection) {
      selected.current = undefined;
      setIsArgumentSheetOpen(false);
    }
  }

  async function submitArguments(answers: QuestionFormAnswer[]): Promise<'applied'> {
    if (!argumentRequest || selected.current !== argumentRequest)
      throw new Error('This prompt is no longer selected.');
    const args = Object.fromEntries(
      answers.filter((answer) => !answer.skipped).map((answer) => [answer.questionId, answer.text]),
    );
    await apply(argumentRequest, args);
    onSelect();
    return 'applied';
  }

  const argumentQuestions: QuestionFormQuestion[] =
    argumentRequest?.choice.prompt.arguments.map((argument) => ({
      id: argument.name,
      question: t('mcp.prompts.argumentTitle', { name: argument.name }),
      description: argument.description,
      required: argument.required,
      selection: 'single',
      options: [],
      input: { label: argument.name, maxLength: 64 * 1024, preserveWhitespace: true },
    })) ?? [];

  const loadingKey = loading && promptKey(loading.choice);
  return (
    <>
      <ComposerPickerSheet
        active={!argumentRequest}
        onClose={close}
        onClosed={() => {
          cancelSelection();
          listIsClosed.current = true;
          if (!argumentIsPresented.current) onClosed?.();
        }}
        open={open}
        returnFocusRef={returnFocusRef}
        size="full"
        testID="chat-prompt-sheet"
        title={t('plugins.mcp.title')}
      >
        {prompts.map((choice, index) => (
          <Picker.Option
            busyIndicator={<Spinner size="sm" />}
            key={promptKey(choice)}
            index={index}
            accessibilityLabel={choice.prompt.title}
            accessibilityState={{ busy: loadingKey === promptKey(choice) }}
            description={choice.serverName}
            icon={<Glyph icon={MessageSquareTextIcon} size="control" />}
            onPress={() => select(choice)}
            testID={`chat-prompt-${choice.serverId}-${choice.prompt.key}`}
          />
        ))}
      </ComposerPickerSheet>
      {argumentRequest ? (
        <UserQuestionSheet
          key={argumentRequest.id}
          open={open && isArgumentSheetOpen && argumentRequest.agentId === agentId}
          questions={argumentQuestions}
          allowSkip={false}
          disabled={!isArgumentSheetOpen || argumentRequest.controller.signal.aborted}
          onClose={cancelSelection}
          onClosed={() => {
            argumentIsPresented.current = false;
            setArgumentRequest(undefined);
            if (listIsClosed.current) onClosed?.();
          }}
          onRespond={submitArguments}
          presentation="overlay"
        />
      ) : null}
    </>
  );
}
