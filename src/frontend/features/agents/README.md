# Agent Screens

This module owns the agent list and editor screens for durable Agents backed by the `/agents`
Data API. Agents and Agent Sessions are the only active conversation configuration and persistence
surfaces.

## Public Interface

- `AgentListScreen` is the root page. [`edit`](./edit/index.tsx) adapts existing edits and template
  creation to `AgentEditor`, and routes blank creation (`/agents/new`) through
  [`create`](./create/index.tsx) (the animated auto-create wizard with a header Manual fallback into
  `AgentEditor`). The chat header uses its sheet presentation.
- When an authenticated enterprise Team context is available, `AgentListScreen` exposes a Team
  Agents pill tab alongside My Agents; selecting a Team Agent opens `/team` for that Agent. When
  the active chat environment is a paired desktop, `AgentListScreen` switches to
  `RemoteAgentListSection` (sharing `ExternalAgentDirectoryList` and `RemoteAgentDetailSheet` with
  Team and remote chat), keeping local `/agents` queries disabled while an external directory is
  active.
- The list header's plus action opens the create-Agent route.
- Blank creation starts with an animated sprout. Creation and editing share one avatar
  button. Tapping it opens the character and palette controls, with emoji, camera and
  photos below. Only a name is required. Next focuses the optional purpose. Manual carries
  the draft avatar, name, purpose and model into the shared editor. Generation can be cancelled
  until the create request begins. A failed create returns to the draft. The completion view
  uses the saved Agent and confirmed bindings, with separate feedback for failed writes.
- Creating from the management list returns to that list. The chat header edits the current Agent
  from its name and switches Agents from the adjacent circle-user button.
- Creating from the Marketplace seeds the shared form with the template's name, instructions
  and emoji, inherits the normal default model and settings, and offers a fixed, keyboard-aware
  Create and start chatting footer. Template identity and source language are retained through
  provider setup; subsequent form edits are never reseeded by a cache or language refresh.
- Tapping a list row starts a draft chat with that Agent, and the row's edit button opens its editor.
- Long-pressing a row lifts it with CherryUI `Sortable`: sliding enters direct drag to reorder the
  list immediately (disabled while searching or multi-selecting), while releasing in place opens a
  contextual menu (Edit agent, Move to top, Select agents, Delete). Choosing Select agents enters
  multi-selection; the shared selection toolbar selects all current search results or confirms batch
  deletion, and back or Done exits selection. Changing the search clears selection. Agents have no
  detail screen.
- The editor's model row opens the shared model-picker bottom sheet for text and image models. New agents seed the global
  default Agent model; an agent saved without a model cannot start a session until one is assigned.
- The editor exposes the Agent definition fields (avatar, name, default model, and instructions),
  standard/minimal mode, and its two-mode tool-approval preference.
  Inference parameters are not part of the Agent editor surface.
- Skill and custom MCP bindings remain isolated per Agent. The editor lists only bound, enabled
  entries; separate Add Skill and Add MCP sheets offer available entries. Removing a Skill binding
  does not uninstall its package. Unavailable enabled bindings retain a status and removal action.
  Installation and connection management stay in their existing library/plugin pages, reachable
  from the add sheets. Connected built-in plugins retain their existing global scope.
- Existing agents save edits automatically without a Save action. Name and instructions wait for
  600 ms of idle input, then save; blur, leaving the page, and backgrounding flush pending text.
  Other fields save immediately. Writes run in order and retain only the latest queued change per
  field. Failed writes keep the draft and offer Retry. A blank name remains invalid and never
  replaces the stored name. New agents still require an explicit Save to create the record.
- Instructions show a five-line summary in both the page and chat details. Edit is the only entry
  and opens the complete instructions directly. An independent full-height
  instruction sheet keeps its header outside the scrolling body; the original form stays mounted
  without expansion or scroll restoration. Done flushes existing auto-saves; new Agents keep their
  instructions in the form draft until Save creates the record.
- Built-in tools, including Health and Reminders, are available for user-directed conversation
  tasks when their model, system and service gates pass; they have no per-Agent switches. Health,
  reminders, calendar, location and image-generation tools load on demand through tool search.
  Selecting an image model saves that model on the Agent; image parameters belong to
  each submission. Image-model conversations remain ordinary Agent Sessions in the chat drawer.
- New agents, including the initial Cherry Agent, default to automatic tool approval. Automatic
  approval promotes only eligible interactive `ask` tools for future turns; it cannot enable a
  missing/disabled tool or bypass system permission and managed-resource checks. Existing agents
  keep their saved approval mode.
- Creation sends presets and emoji with the Agent definition. Photos use `PUT /agents/:id/avatar`
  after the create request returns an id. Existing Agents use that endpoint for all three
  kinds of avatar. The [avatar sheet](../../components/Avatar/README.md) supports replacement
  while preserving the current value on dismissal without a selection. The preinstalled Cherry
  Agent and onboarding use `🍒`. Unset avatars use the red mochi character.

## Organization

- [`edit/index.tsx`](./edit/index.tsx) parses route parameters and resolves template content before mounting
  the shared editor. Once selected, template content and source language belong to the draft;
  background refreshes or removals cannot replace user edits. First-use failures offer Retry
  before the form opens.
- The form, auto-save hook, binding sections and pure helpers belong to
  [AgentEditor](../../components/AgentEditor/README.md).
- The list and editor use grouped cards on the ordinary page background. Manual creation,
  template creation and editing share a centered
  avatar and underlined name, then instructions, mode/model and approval, and MCP
  bindings. Existing Agents also expose Skill bindings. Create
  writes photos and MCP bindings after the record exists. Edit deletes after confirmation and
  returns to the previous screen.
- The editor's route is the one screen in this stack with an opaque header, so the native stack owns
  the top inset. Under the stack's floating header that inset comes from `useHeaderHeight()`, which
  reports an estimate until the native header measures itself and so drops the content into place a
  frame after the push finishes. The bottom inset stays hand-rolled either way, because the avatar
  picker's full-screen modal wipes whatever the scroll view adjusted for itself.
- Cross-screen UI comes from neutral modules under `src/frontend/components`.


Agents can also be created and edited through the conversation's deferred Agent management tools,
without an editor switch. The tools reuse `AgentService`; tool-created Agents inherit the global
default model. Guarded tool updates preserve omitted
fields and reject stale `updatedAt`
versions. Committed create/update operations publish Data API cache invalidations for the list and
changed record. Existing editor drafts are not replaced by incoming cache refreshes.
