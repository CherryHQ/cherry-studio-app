import type { ConversationMessage } from '@/frontend/appShell/conversation';
import type {
  HistoryVersion,
  RemoteConversationSnapshot,
} from '@/frontend/appShell/conversation/remote';

type RetainedRow = { message: ConversationMessage; previousVersion?: HistoryVersion };
export type TerminalRowCache = WeakMap<
  ConversationMessage,
  { row: ConversationMessage; merged: ConversationMessage }
>;

export type ConversationPresenterState = Readonly<{
  retained: ReadonlyMap<string, RetainedRow>;
  lastLive: readonly ConversationMessage[];
  previousVersion?: HistoryVersion;
  settled: ReadonlySet<string>;
  result: readonly ConversationMessage[];
}>;

const EMPTY_MESSAGES: readonly ConversationMessage[] = [];

export const INITIAL_CONVERSATION_PRESENTER_STATE: ConversationPresenterState = {
  retained: new Map(),
  lastLive: EMPTY_MESSAGES,
  previousVersion: undefined,
  settled: new Set(),
  result: EMPTY_MESSAGES,
};

/** Appends a terminal result to the row it ends; unchanged inputs keep the merged row. */
function withTerminal(
  existing: ConversationMessage,
  row: ConversationMessage,
  terminalRows: TerminalRowCache,
): ConversationMessage {
  const cached = terminalRows.get(existing);
  if (cached?.row === row) return cached.merged;
  const content =
    existing.display.data?.parts?.flatMap((part, index) =>
      part.type === 'data-error' ? [] : [{ part, key: existing.display.data?.partKeys?.[index] }],
    ) ?? [];
  const merged: ConversationMessage = {
    ...existing,
    state: row.state,
    display: {
      ...existing.display,
      status: row.display.status,
      data: {
        ...existing.display.data,
        parts: [...content.map(({ part }) => part), ...(row.display.data?.parts ?? [])],
        partKeys: content.every(({ key }) => key !== undefined)
          ? [...content.map(({ key }) => key!), ...(row.display.data?.partKeys ?? [])]
          : undefined,
      },
    },
  };
  terminalRows.set(existing, { row, merged });
  return merged;
}

/**
 * Pure transition for ConversationPresenter. Safe to invoke during render under concurrent
 * rendering and StrictMode without mutating previously committed state.
 */
export function advanceConversationPresenter(
  state: ConversationPresenterState,
  snapshot: RemoteConversationSnapshot,
  history: readonly ConversationMessage[],
  installedVersion: HistoryVersion | undefined,
  hasNewerMessages = false,
  terminalRows: TerminalRowCache = new WeakMap(),
): { state: ConversationPresenterState; messages: readonly ConversationMessage[] } {
  if (snapshot.freshness.state === 'retired') {
    return { state: INITIAL_CONVERSATION_PRESENTER_STATE, messages: EMPTY_MESSAGES };
  }
  const retained = new Map(state.retained);
  const settled = new Set(state.settled);
  const liveKeys = new Set(snapshot.liveMessages.map((message) => message.key));
  for (const message of state.lastLive)
    if (!liveKeys.has(message.key) && !retained.has(message.key))
      retained.set(message.key, { message, previousVersion: state.previousVersion });
  const persistedKeys = new Set(history.map((message) => message.key));
  const terminalKeys = new Set(
    snapshot.executions.flatMap((execution) =>
      execution.terminal && !settled.has(execution.id) ? [execution.terminal.message.key] : [],
    ),
  );
  for (const [key, value] of retained) {
    if (
      liveKeys.has(key) ||
      (!terminalKeys.has(key) &&
        installedVersion === snapshot.historyVersion &&
        installedVersion !== undefined &&
        (persistedKeys.has(key) || installedVersion !== value.previousVersion))
    )
      retained.delete(key);
  }
  const lastLive = snapshot.liveMessages;
  const previousVersion = snapshot.historyVersion;
  if (hasNewerMessages) {
    return {
      state: { retained, lastLive, previousVersion, settled, result: state.result },
      messages: history,
    };
  }
  const merged = new Map(history.map((message) => [message.key, message]));
  for (const { message } of retained.values())
    if (!merged.has(message.key)) merged.set(message.key, message);
  for (const message of snapshot.liveMessages) merged.set(message.key, message);
  const executions = new Set<string>(snapshot.executions.map((execution) => execution.id));
  for (const ref of settled) if (!executions.has(ref)) settled.delete(ref);
  for (const execution of snapshot.executions) {
    const terminal = execution.terminal;
    if (!terminal || settled.has(execution.id)) continue;
    const row = terminal.message;
    const persisted = history.find((message) => message.key === row.key);
    if (
      terminal.durable &&
      terminal.historyReady &&
      installedVersion === snapshot.historyVersion &&
      persisted?.state === row.state
    ) {
      settled.add(execution.id);
      retained.delete(row.key);
      merged.set(row.key, persisted);
      continue;
    }
    const existing = merged.get(row.key);
    merged.set(row.key, existing ? withTerminal(existing, row, terminalRows) : row);
  }
  const next = [...merged.values()];
  const result =
    next.length !== state.result.length ||
    next.some((message, index) => message !== state.result[index])
      ? next
      : state.result;
  return {
    state: { retained, lastLive, previousVersion, settled, result },
    messages: result,
  };
}

/** Retains live rows until history has successfully installed the revision that removed them. */
export class ConversationPresenter {
  private state: ConversationPresenterState = INITIAL_CONVERSATION_PRESENTER_STATE;
  private readonly terminalRows: TerminalRowCache = new WeakMap();
  update(
    snapshot: RemoteConversationSnapshot,
    history: readonly ConversationMessage[],
    installedVersion: HistoryVersion | undefined,
    hasNewerMessages = false,
  ): readonly ConversationMessage[] {
    const next = advanceConversationPresenter(
      this.state,
      snapshot,
      history,
      installedVersion,
      hasNewerMessages,
      this.terminalRows,
    );
    this.state = next.state;
    return next.messages;
  }
}
