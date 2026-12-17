# Message Editing & In-Place Version Switching

> Status: M7 architecture, persistence, and UI specification (`feat/m7-message-edit-versions`, base `cce5bf99ec`)

This reference documents dual-mode user message editing (**Save & Resend** and **Save Only** with
prior-revision inspection) and in-place `< 1/N >` version switching inside `MessageActions` for
both edited user turns and regenerated assistant turns.

## 1. Goals & Non-Goals

### Goals

- **Dual-Mode User Message Edit**: tapping the existing Edit icon in `UserMessageToolbar` enters
  composer edit mode with a single-layer edit header and two explicit commit paths:
  1. **Save & Resend** (Composer's primary circular send button, labeled
     `chat.input.editing.saveAndResend`): creates a sibling user message under the same `parentId`
     and triggers a fresh AI reply without forcing a sidebar branch fork.
  2. **Save Only** (compact inline monochrome capsule, `Button variant="secondary" shape="pill"`
     `size="xs"`, nestled directly inside the single-row floating `Composer.EditingBanner` pill
     beside the `×` cancel icon): edits the settled user message's text in place without re-running
     or deleting subsequent replies, recording the prior text revision so a subtle `Edited` cue
     (`text-xs text-muted-foreground`) appears beneath the bubble and expands on tap to inspect
     previous edits.
- **In-Place `< 1/N >` Version Switcher**: when a user turn has multiple edited-and-resent sibling
  versions (`questionBranch.siblings.length > 1`) OR an assistant turn has multiple regenerated or
  multi-model sibling versions (`branch.siblings.length > 1`), render a restrained monochrome
  inline stepper (`‹ 2/3 ›`, `font-mono text-xs text-muted-foreground`, comfortable 32dp hit
  targets, `haptics.selection()` on commit) directly inside `MessageActions`. When `total <= 1`,
  render nothing (**Rest = Silent**).
- **Reusable CherryUI Primitives**: expose `VersionStepper` and `EditedHistoryDisclosure` from
  `@cherrystudio/ui/components` strictly complying with [Design Spec](../../../DESIGN.md).

### Explicit Non-Goals

- Do **not** modify `packages/universal`.
- Do **not** build a second tree/version store or parallel branch-tracking table.
- Do **not** alter `SessionBranchTreeSetting` (`ui.sidebar.session_tree_enabled`) or sidebar
  fork-tree behavior.
- Do **not** expose unsupported edit or version-switching controls on remote desktop or Team Agent
  read-only transcripts.

## 2. Data Model & Reuse of Existing Session Tree

Cherry Mobile already persists every conversation as an adjacency-list tree in SQLite
([Agent Persistence](../agent/agent-persistence.md)):

```mermaid
flowchart TD
  S["agent_session (activeNodeId, runtimeRevision)"] --> U1["User v1 (parentId=NULL, data.editHistory)"]
  S --> U2["User v2 (parentId=NULL, sibling via Save & Resend)"]
  U1 --> A1["Assistant v1 (parentId=U1)"]
  U1 --> A2["Assistant v2 (parentId=U1, sibling via Regenerate)"]
  A1 --> U3["Follow-up User (parentId=A1)"]
  U2 --> A3["Assistant reply to v2 (parentId=U2)"]
```

Every version-switching path reuses the single existing authority:

| Operation | Existing Owner Reused | Tree / Persistence Effect |
| --- | --- | --- |
| **Save & Resend** (user edit) | `AgentProtocol.editUserMessage` -> `DurableAgentHost.editUserMessage` -> `SqliteAgentSessionStore.reserveSubmission` | Inserts a new sibling user row with `parentId = edited.parentId ?? null` and reserves its fresh assistant reply; selects the new branch leaf. Original user message and descendants remain untouched. |
| **Regenerate / Answer With** (assistant) | `AgentProtocol.retryMessage` -> `DurableAgentHost.retryMessage` -> `SqliteAgentSessionStore.reserveAnswer` | Inserts a sibling assistant row under the same user `parentId` and selects it. Original answer and descendants remain untouched. |
| **In-Place Version Switch** (`‹ 1/N ›`) | `AgentProtocol.selectMessage` -> `DurableAgentHost.selectMessage` -> `SqliteAgentSessionStore.selectMessage` | Moves `agent_session.activeNodeId` to the newest leaf below `targetId` (`newestLeafIdSql`), switching the entire subtree cleanly without calling a model or disturbing background branches. |
| **Sibling Projection** | `AgentSessionMessageService.withSiblings` + `withLiveSiblings` + `toAgentMessageListItem` | Attaches creation-ordered `siblings` whenever a parent has `> 1` children (`questionBranch` for `user`, `branch` for `assistant`). |

No second tree table, no client-side mirror store, and no SQLite schema migration are introduced.

## 3. Save-Only Edit History Persistence

### Storage Shape (`agent_session_message.data.editHistory`)

Mirroring local reading aids (`agent_session_message.data.translations`), Save-Only revision
history lives in the existing JSON column `agent_session_message.data`:

```ts
export const MAX_MESSAGE_EDIT_HISTORY = 20;

export type MessageEditRevision = {
  text: string;      // Canonical prior visible user text
  editedAt: number;  // Epoch millis when this revision was superseded
};

export type MessageEditHistory = MessageEditRevision[];
```

- **Zero schema migration**: `agent_session_message.data` defaults to `{}`. Existing rows without
  `editHistory` remain valid.
- **Fault isolation**: `readMessageEditHistory` validates with `safeParse` in `toAgentMessageView`
  so corrupted metadata never hides a message.
- **Bounded retention**: `appendMessageEditRevision` caps history at `MAX_MESSAGE_EDIT_HISTORY`
  (20 revisions), retaining the most recent prior revisions.
- **Fork, backup, and runtime isolation**: `forkSession` copies `data` verbatim; SQLite backups
  carry the row automatically; model replay reads only `parts`, so `editHistory` never enters LLM
  prompts.

### Atomic Write & Runtime Consistency (`AgentProtocol.saveUserMessageEdit`)

1. **Command admission**: `DurableAgentHost.saveUserMessageEdit` requires an idle Session
   (`assertIdle`), admits a `'command'` (not a `'turn'`), syncs the Session, and loads the target
   settled `user` message.
2. **No-op short-circuit**: if `parsed.text.trim()` equals the current canonical user text
   (`extractUserMessageEditableText`), return the unchanged message without writing a redundant
   revision.
3. **Part & reference preservation**: `remapUserMessageTextParts` updates the primary text part
   in place (keeping its `id`, `state: 'done'`, `skillSelections`, `skillAction`, and remapping
   surviving inline plugin/skill/selection/SSH/quote references) while preserving every existing
   non-text part (`file` attachments, `purpose`, `attachmentReport`) verbatim.
4. **Transactional SQLite update** (`SqliteAgentSessionStore.saveUserMessageEdit`):
   - Verifies non-deleted Session, `session.runtimeRevision === input.expectedRevision`, no
     unsettled rows in the Session, `source.role === 'user'`, and settled status.
   - Verifies optimistic concurrency (`expectedText` matches current text when supplied).
   - Appends `{ text: previousText, editedAt }` to `source.data.editHistory` and clears any stale
     `source.data.translations`.
   - Clears `contextCheckpoint` from the edited message forward (`clearCheckpointsFrom`) and
     increments `agent_session.runtimeRevision` so future model turns rebuild against the updated
     user text instead of stale compacted summaries.
   - Rewrites message parts via `writeAgentSessionMessagePartsTx`, which refreshes `searchableText`
     and fires the FTS5 update trigger (`agent_session_message_au`).
   - Preserves `parentId`, `turnId`, `pos`, `activeNodeId`, and all subsequent replies untouched.
5. **Live overlay & sibling stability**: `DurableAgentHost` detaches obsolete Pi working copies,
   re-attaches `listBranchSiblings` if the user row already has siblings (preventing any stepper
   flicker), and publishes `message.edited` + `session.updated`. `AgentSessionChatClient` retains
   an edited live user message during `reconcilePersistedMessages` until the refetched persisted
   row catches up (`updatedAt >= liveMessage.updatedAt` and matching `editHistory` length).

## 4. Dual-Mode Edit UX & Composer Ownership

- **Entry**: tapping `user-message-edit` in `UserMessageToolbar` opens the existing composer edit
  session (`ChatEditingProvider.beginEdit`), highlighting the edited bubble (`border-border-selected`)
  and marking subsequent messages with the quiet continuation rail (`border-border-subtle`), while
  stashing the interrupted composer draft and attachments.
- **Single-layer mode selection**:
  - `Composer.EditingBanner` remains ONE sleek single-row floating pill (`Surface shape="pill"`,
    `testID="chat-input-editing-banner"`): `[PencilIcon] Editing` (plus optional `· N attachments`)
    on the left, and the compact inline **Save only** capsule
    (`Button variant="secondary" shape="pill" size="xs" haptic="light"`,
    `testID="chat-input-editing-save-only"`, via `Composer.EditingBanner`'s `action` slot) right
    beside the `×` Cancel icon on the right — zero stacked second action row above the composer.
    Shown only when `editing.canSaveOnly` is true and `saveMessageEdit` is available.
  - **Save & resend** is owned directly by the Composer's own primary circular send button
    (`Composer.Send`, given `labels.send = t('chat.input.editing.saveAndResend')` and
    `labels.sendFailed = t('chat.messageActions.editQuestionFailed')` via `ChatInputComposer`), and
    keyboard Return when `enter_to_send` is enabled.
  - When `editing.canSaveAndResend === false` (or when no sendable model is configured / approval
    is pending), the primary circular send button stays disabled while the inline **Save only**
    capsule remains usable; when the draft is blank, unchanged from `editing.initialText.trim()`,
    while Save Only is in flight (`loading`), or while the Session is busy, both paths stay
    disabled.
- **Draft recovery**: `useChatEditDraft.submitEdit` supports `clearBuffer: true` for direct banner
  actions—clearing the edit buffer before awaiting persistence, restoring the stashed draft +
  attachments on commit without concatenating the edited prompt, and restoring the user's unsaved
  edit text plus showing a translated danger toast on failure.

## 5. CherryUI Primitives & `DESIGN.md` Compliance

### `VersionStepper` (`packages/ui/src/components/version-stepper`)

- **Rest = Silent**: returns `null` whenever `total <= 1` or `!Number.isFinite(total)`.
- **Visual tokens**: pure monochrome, zero literal colors:
  - Counter: `font-mono text-xs text-muted-foreground tabular-nums` (`min-w-7 text-center`).
  - Step controls: `TactilePressable` with explicit 32dp × 32dp hit surface (`size-8 items-center
    justify-center rounded-full`), `hitSlop={6}` (effective 44dp touch area), pressed highlight
    `bg-secondary`, disabled `opacity-40`, `ChevronLeftIcon` / `ChevronRightIcon`
    (`size-3.5 text-muted-foreground`).
- **Tactile & motion craft**: triggers `haptics.selection()` on committed `onPress` (never
  `onPressIn`); press scale honors live Reduce Motion through `useTactilePress`.
- **Placement**:
  - User turns: inside `<MessageActions.User>` (`ChatMessage.tsx`, `testID="question-version"`).
  - Assistant turns: directly inside `<MessageActions testID="assistant-message-toolbar">`
    (`AssistantMessageToolbar.tsx`, `testID="assistant-version"`). Both call
    `useMessageListDisclosureToggle()` (`preserveReadingPosition()`) before `selectBranch` so
    switching to a taller/shorter version never jerks the scroll viewport.

### `EditedHistoryDisclosure` (`packages/ui/src/components/edited-history-disclosure`)

- **Rest = Silent**: returns `null` when `revisions.length === 0`.
- **Collapsed cue**: quiet inline `TactilePressable` inside `BackgroundPressExclusion`, displaying
  localized `Edited` (`text-xs text-muted-foreground`) + `DisclosureChevron` (`size-3
  text-muted-foreground`), `hitSlop={8}`, zero card border or tint at rest, firing
  `haptics.selection()` on toggle.
- **Expanded panel**: uses CherryUI's `DisclosureContent` (`animateOnMount={false}`, reduced-motion
  safe) with an opaque semantic surface (`rounded-2xl border border-border-subtle bg-card px-3
  py-2.5` for guaranteed >= 4.5:1 contrast in light, dark, and custom-wallpaper modes), hairline
  separators (`border-t border-border-subtle`), revision label + `font-mono text-xs
  text-muted-foreground` timestamp, and selectable prior text (`text-sm text-muted-foreground`).

## 6. Remote / Team Graceful Boundaries & Preserved Features

- **Capability-driven actions**: `ConversationMessage['actions']` separates `editQuestion`
  (Save & Resend), `saveQuestionEdit` (Save Only), and `select` (branch switching).
- **Local sessions** (`localConversationView.ts`): populate all three for eligible settled rows.
- **Remote desktop** (`remoteConversationViews.ts`) & **Team Agent** (`teamConversationView.ts`):
  expose `actions: {}` — Edit and VersionStepper controls stay absent on read-only transcripts, and
  partial-capability sources automatically expose only the edit mode(s) they support.
- **`SessionBranchTreeSetting`**: untouched (`ui.sidebar.session_tree_enabled`).
- **Assistant `EditReplyScreen` & `MessageAnswerCards`**: preserved without breaking existing reply
  editing or multi-model card browsing.

## 7. Files Changed & Audit Checklist

### Core Files

- `docs/references/chat/message-edit-and-versions.md` — this spec & audit record
- `docs/references/ui-capabilities.md` — register `VersionStepper` and `EditedHistoryDisclosure`
- `packages/ui/src/components/version-stepper/` — `VersionStepper` primitive + Jest tests
- `packages/ui/src/components/edited-history-disclosure/` — `EditedHistoryDisclosure` primitive + Jest tests
- `packages/ui/src/components/composer/components/composer-accessories.tsx` — single-row inline `action` slot on `ComposerEditingBanner`
- `packages/ui/src/components/index.ts` — public named exports
- `src/shared/data/types/messageEditHistory.ts` — Zod schema + bounded append + tolerant reader
- `src/shared/utils/userMessageEdit.ts` — canonical text extraction + reference-preserving part remapping + Jest tests
- `src/shared/contracts/agent/{views,inputs,protocol,index}.ts` — `editHistory` view field & `saveUserMessageEdit` contract
- `src/backend/data/db/schemas/agentSessionMessage.ts` & `src/backend/data/services/utils/agentSessionRows.ts` — `data.editHistory` projection
- `src/backend/ai/agent/sessionStore/{AgentSessionStore,SqliteAgentSessionStore}.ts` — transactional `saveUserMessageEdit`
- `src/backend/ai/agent/host/{DurableAgentHost,MobileAgentHost}.ts` — host command orchestration + sibling preservation
- `src/frontend/components/Message/types.ts` & `src/frontend/appShell/conversation/contracts.ts` — `editHistory` & `saveQuestionEdit` action
- `src/frontend/features/chat/runtime/{AgentSessionChatClient,agentMessageProjection,localConversationView,ChatProvider}.ts(x)` — client, projection, reconciliation & controls
- `src/frontend/features/chat/context/ChatEditingProvider.tsx` — dual-mode capabilities on `ChatEditingTarget`
- `src/frontend/features/chat/components/ChatWorkspace/{context/ChatMessageRowContext,context/AssistantMessageActionsProvider,components/ChatMessage,components/AssistantMessageToolbar}.tsx` — `VersionStepper` & `EditedHistoryDisclosure` integration
- `src/frontend/features/chat/components/ChatInput/{hooks/useChatEditDraft,ChatInput}.tsx` — dual-mode Save & Resend / Save Only controls
- `src/frontend/i18n/locales/*.json` — all 13 locales translated and sorted
- Co-located Jest unit tests for `VersionStepper`, `EditedHistoryDisclosure`, `userMessageEdit` / `messageEditHistory`, `ChatMessage`, `AssistantMessageToolbar`, `ChatInput`, `useChatEditDraft`, `localConversationView`, `AgentSessionChatClient`, `DurableAgentHost`, and `SqliteAgentSessionStore`

### Audit Checklist

- [x] Reuses existing `parentId` / `siblingsGroupId` / `activeNodeId` session tree with zero duplicate store
- [x] Zero changes to `packages/universal`
- [x] Zero literal color values in `packages/ui/src` and `src`
- [x] `VersionStepper` and `EditedHistoryDisclosure` return `null` at rest (`total <= 1` / no edits)
- [x] `VersionStepper` uses `font-mono text-xs text-muted-foreground`, 32dp controls + `hitSlop`, `haptics.selection()` on `onPress`
- [x] Reduced-motion safe (`useTactilePress`, `DisclosureContent`, `DisclosureChevron`)
- [x] Remote and Team sources gracefully omit unsupported edit modes and version switchers
- [x] All 13 locale catalogs updated with sorted keys and zero `[to be translated]` placeholders
- [x] Static checks (`npx oxlint`, `npx oxfmt --check`, `git diff --check`) run on changed files

## 8. Intentionally Skipped Checks

Per the M7 session authorization guardrails, the following verification commands are intentionally
**skipped** in this authoring pass and delegated to authorized verification/CI:

- `pnpm test` / `jest` (unit and integration test execution)
- `pnpm typecheck` / `tsc --noEmit` (TypeScript compilation check)
- `pnpm check:changed` / `pnpm design:check` / `pnpm ui:check-boundaries` / `pnpm i18n:check`
- `pnpm install` / `pnpm rebuild` / native builds / simulator or device visual verification (Light, Dark, Reduce Motion)
- `git push` / `gh pr create`
