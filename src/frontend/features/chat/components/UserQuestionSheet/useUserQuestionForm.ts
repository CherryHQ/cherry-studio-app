import { useRef, useState } from 'react';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { isQuestionControlValue, type AgentUserQuestion } from '@/shared/contracts/agent';

/** Presentation model shared by conversation questions and MCP prompt parameters. */
export type QuestionFormOption = { id: string; label: string; description?: string };
export type QuestionFormQuestion = {
  id: string;
  header?: string;
  control?: AgentUserQuestion['control'];
  question: string;
  description?: string;
  /** Overrides the request's skip policy for a field with its own requirement. */
  required?: boolean;
  input?: { label: string; maxLength?: number; preserveWhitespace?: boolean };
  textChanges?: readonly { before: string; after: string; reason: string }[];
  selection: 'single' | 'multiple';
  options: readonly QuestionFormOption[];
};
export type QuestionFormAnswer = {
  questionId: string;
  selectedOptionIds: string[];
  text: string;
  skipped: boolean;
};

export type UserQuestionFormProps = {
  questions: readonly QuestionFormQuestion[];
  /** Default skip policy for questions without their own requirement. */
  allowSkip: boolean;
  disabled: boolean;
  /**
   * Resolves `applied` once the request is settled and `pending` when the response is in flight
   * without a receipt, such as after a connection loss; rejects when it was refused.
   */
  onRespond(answers: QuestionFormAnswer[]): Promise<'applied' | 'pending'>;
};

type AnswerDraft = Omit<QuestionFormAnswer, 'questionId'>;

const emptyAnswer: AnswerDraft = { selectedOptionIds: [], text: '', skipped: false };

/** The caller keys this form by the complete request so replaced calls cannot share drafts. */
export function useUserQuestionForm({
  questions,
  allowSkip,
  disabled,
  onRespond,
}: UserQuestionFormProps) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState(() => new Map<string, AnswerDraft>());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const appliedRef = useRef(false);
  const { getState, isActive, run } = useAsyncAction();
  const question = questions[index];
  const answer = answers.get(question.id) ?? emptyAnswer;
  const control = question.control;
  // A switch or slider has a visible position even before touch. Only the explicit
  // Next/Submit action confirms it. Paging past this field leaves it unanswered.
  const proposed =
    answer.skipped || answer.text || !control || control.kind === 'integer'
      ? undefined
      : control.kind === 'switch'
        ? 'false'
        : String(control.min);
  const invalid = Boolean(control && answer.text && !isQuestionControlValue(control, answer.text));
  const locked = disabled || busy;
  const isLast = index === questions.length - 1;
  // Direct decisions settle the whole request; multi-question forms keep ordinary drafts.
  const isReview =
    questions.length === 1 &&
    question.selection === 'single' &&
    Boolean(question.textChanges?.length) &&
    question.options.length > 0;
  const answered = proposed !== undefined || isAnswered(answer, isReview);
  const canSkip = !isReview && !(question.required ?? !allowSkip);
  const isComplete = isFormComplete(questions, answers, allowSkip, isReview);
  const action: 'submit' | 'next' | 'skip' = isLast
    ? 'submit'
    : answered || !canSkip
      ? 'next'
      : 'skip';
  const canAct =
    !invalid && (action === 'submit' ? isComplete : action === 'next' ? answered : true);

  function isLocked() {
    return disabled || !isActive() || appliedRef.current || getState().status === 'running';
  }

  function change(update: (answer: AnswerDraft) => AnswerDraft) {
    if (isLocked()) return;
    setFailed(false);
    setAnswers((current) =>
      new Map(current).set(question.id, update(current.get(question.id) ?? emptyAnswer)),
    );
  }

  function select(id: string) {
    change((current) => ({
      ...current,
      skipped: false,
      selectedOptionIds: current.selectedOptionIds.includes(id)
        ? current.selectedOptionIds.filter((selected) => selected !== id)
        : question.selection === 'single'
          ? [id]
          : [...current.selectedOptionIds, id],
    }));
  }

  function navigate(next: number) {
    if (isLocked()) return;
    setIndex(Math.max(0, Math.min(questions.length - 1, next)));
  }

  function skip() {
    if (!canSkip) return;
    change(() => ({ ...emptyAnswer, skipped: true }));
    navigate(index + 1);
  }

  async function submit(drafts = answers) {
    if (isLocked() || !isFormComplete(questions, drafts, allowSkip, isReview)) return;
    const response = questions.map((question) => {
      const { id, input } = question;
      const answer = drafts.get(id);
      return answer && isAnswered(answer, isReview)
        ? {
            ...answer,
            text: input?.preserveWhitespace ? answer.text : answer.text.trim(),
            skipped: false,
            questionId: id,
          }
        : { ...emptyAnswer, skipped: true, questionId: id };
    });
    await run(async ({ isCurrent }) => {
      setAnswers(drafts);
      setBusy(true);
      setFailed(false);
      try {
        const outcome = await onRespond(response);
        if (!isCurrent()) return;
        // An applied request stays locked until its owner removes the form.
        if (outcome === 'applied') appliedRef.current = true;
        else setBusy(false);
      } catch {
        if (!isCurrent()) return;
        setBusy(false);
        setFailed(true);
      }
    });
  }

  async function respondOption(id: string) {
    if (!isReview || !question.options.some((option) => option.id === id)) return;
    await submit(
      new Map(answers).set(question.id, {
        selectedOptionIds: [id],
        text: '',
        skipped: false,
      }),
    );
  }

  function advance() {
    if (!canAct) return;
    if (proposed !== undefined) {
      const confirmed = { ...emptyAnswer, text: proposed };
      if (isLast) void submit(new Map(answers).set(question.id, confirmed));
      else {
        change(() => confirmed);
        navigate(index + 1);
      }
      return;
    }
    if (action === 'submit') void submit();
    else if (action === 'skip') skip();
    else navigate(index + 1);
  }

  return {
    action,
    advance,
    allowSkip,
    answer,
    busy,
    canAct,
    failed,
    index,
    invalid,
    proposed,
    isReview,
    isComplete,
    locked,
    navigate,
    question,
    questions,
    respondOption,
    select,
    skip,
    submit: () => submit(),
    setText: (text: string) => change((current) => ({ ...current, text, skipped: false })),
  };
}

function isAnswered(answer: AnswerDraft | undefined, isReview: boolean) {
  if (!answer) return false;
  // Saving reviewed changes requires a choice, rather than a skip or an unresolved suggestion.
  if (isReview) return answer.selectedOptionIds.length === 1 && !answer.text.trim();
  return answer.selectedOptionIds.length > 0 || Boolean(answer.text.trim());
}

function isFormComplete(
  questions: readonly QuestionFormQuestion[],
  answers: ReadonlyMap<string, AnswerDraft>,
  allowSkip: boolean,
  isReview: boolean,
) {
  return questions.every((question) => {
    const answer = answers.get(question.id);
    if (question.control && answer?.text && !isQuestionControlValue(question.control, answer.text))
      return false;
    return (!isReview && !(question.required ?? !allowSkip)) || isAnswered(answer, isReview);
  });
}
