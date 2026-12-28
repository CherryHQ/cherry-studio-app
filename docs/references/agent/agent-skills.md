# Agent Skills

Standard mode exposes Skill discovery, installation, authoring and reading only when the selected model
supports native function calling, matching Desktop's tool-catalog gate. Models without function
calling still support ordinary chat and supported direct images; explicit Skill selections and
management requests fail before discovery. Minimal and pure modes do not use Skills. **Add in chat** and **Create Skill**
are offered only while the current Agent is in standard mode; without a current Agent it uses a
standard-mode Agent, and opens the Agent list with setup guidance when none exists.

Cherry Mobile owns Skill discovery, package validation, installation, Agent bindings and per-turn
instruction context. Plugins and Skills have separate sidebar entries and pages.
The Skills library provides installed search, document reading, creation, update and uninstall.
Lists show names and descriptions without environment-status captions. Detail pages present the
complete entry as Markdown, including before installation; revision hashes, file counts and
provenance rows stay out of the reading surface. Known static execution limitations remain visible
and accompany instructions supplied to the Agent.
The reading surface offers an explicit AI translation icon in the top-right navigation bar, before
the overflow menu when present. It translates the description and document into the current app
language using the configured translation model (or the default model when unset), shows progress
in place, and switches to an original-text
action once translated. The user can return to the original
text; translation never changes installed files or the instructions supplied to the Agent. Requests
are cancellable and are not made on page load. Successful translations are saved in the existing
local persistent UI cache by package content hash and language, and appear immediately when the
same document is reopened, including after an app restart. A changed package or another language
uses its own translation; truncated, failed and cancelled requests are not saved. The existing
update action is labeled **Update skill** because it applies the upstream content directly.
Installed Skills are available by default, with no library enablement switch. Agent settings retain
individual bindings as the isolation boundary and show only enabled bindings. Add Skill opens a
separate picker of installed, available packages; removing an entry unbinds it without uninstalling
the package. Installation and updates stay in the Skill library, reachable from that picker.
An enabled binding makes a Skill available for the model to choose when relevant. A composer reference
requests its use and supplies its full instructions for that turn; it is not a request to install
the Skill or open a file viewer.

The [Cherry Mobile Skills package](../../../packages/mobile-skills/README.md) supplies the offline
[Cherry Office](../../../packages/mobile-skills/skills/cherry-office/SKILL.md) and
[Cherry HTML](../../../packages/mobile-skills/skills/cherry-html/SKILL.md) directories. Startup validates
and publishes the bundled packages into the active library offline. It does not bind any Agent.
App updates keep local installation IDs and Agent choices. The library labels the packages as
built in and omits update and uninstall. An existing personal installation keeps its own folder
and identity without blocking the other package. Retired notes, research-brief and daily-agenda
packages remain backup-only and do not reserve their names.

Library search matches the displayed built-in description in the current app language. The
client sends the matching built-in names with the literal query. The library checks package
ownership and applies both matches before pagination. Personal packages keep their own text.
Agent and composer searches retain their existing scopes.

The Cherry Office entry points to a separate guide for each requested Office format. The guides adapt
[Anthropic's Office Skills](https://github.com/anthropics/skills/tree/c82f95bc9d46711013adb11f692bcd915f559ce0/skills)
for the mobile tools, runtime and file delivery. Each reference identifies its source.
The offline package includes the Apache 2.0 license. Examples run through the app's Office
script job in tests. They demonstrate theme-aware layouts, editable charts, Word styles and
formulas with cached values. They never execute on install or load. Only permitted tools can
access files. Package checks cannot verify rendered layout or recalculate a workbook.

Cherry HTML covers explicitly requested standalone pages. It packages Anthropic's
[Frontend Design](https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md),
[Playground](https://github.com/anthropics/claude-plugins-official/blob/03ee161f621d745fa84a4b88e935cebdbf446fd3/plugins/playground/skills/playground/SKILL.md) and
[Build Dashboard](https://github.com/anthropics/knowledge-work-plugins/blob/f25a35d97b8f776bae5361a19172c4d23b7694d6/data/skills/build-dashboard/SKILL.md)
guides with their Apache 2.0 license. The Skill links to the relevant guide. `read_skill_file`
can then load the selected playground template or the dashboard's chart, filter or CSS section.
The date and combined filter examples use inclusive calendar days in the report's time zone.
Plain dates and report-local times keep their day. Timestamps with offsets use the report zone
(UTC in the example unless configured). Clearing both dates removes the date filter.
Simple calculators, HTML slides and file delivery have separate mobile examples and guidance.
A portable page embeds essential assets and works without an app bridge or access to local files.
The [viewer](../../../src/frontend/utils/readFileText.ts)
and [conversion](../html-conversion.md) retain the 1 MiB preview limit. In-chat interaction stays with OpenUI or
Markdown. Even when the Skill is active, a question about code, a chart or an unsupported card
does not request a file. All file access and generation still use the turn's permitted tools.

On an eligible standard turn the Host checks each built-in Skill without a binding against its
own authoring tools. Only one built-in suggestion can ask the user a question in that request.

- `write_file` is visible without tool discovery. To avoid advertising HTML on every turn, the
  Host considers it only when current user text names HTML, HTML5, .html, .htm, or an explicit
  Chinese standalone-webpage creation request (such as creating or saving an 独立网页 / 单页网页 /
  单文件网页 / 离线网页 / 网页文件), ignoring common fenced code, web links, and common input-only
  webpage mentions. Only an available writer carries the suggestion. This format check never
  authorizes a file write or changes the routing of bound Skills.
- Only the four on-demand Office authoring tools can carry the Office suggestion. They remain
  eligible when the user supplies HTML as source material. For example, converting a report
  from HTML to Excel should use the workbook tool and the Office guide. The initial prompt,
  readers and inspection tools stay free of the Office offer.

The model must still recognize a request to create or substantially redesign the file and prefer
matching personal Skills. When the library includes manual-only, disabled or unbound personal
packages, the suggestion calls for checking their descriptions first. The app enforces consent.

Only a direct `load_skill` request for the offered ID opens the app's localized question.
This also applies in automatic tool mode. Concurrent requests for the same Skill share the answer.
A different Skill cannot reuse it or open another question, even across a live tool refresh.
Before asking, the service measures the pinned package's entry with its environment and
compatibility notes. Only the count leaves the service. The tool reserves that space for the
pending answer, so concurrent loads cannot take it. A failed or declined load releases the space.
If the entry cannot be read or cannot fit, the one-time question stays available for a later turn.

Just before asking, the app reserves the suggestion once per built-in Skill and local profile
in a device-local preference. Preparing a turn or discovering a tool does not consume it.
An interruption after this write can consume the suggestion before the dialog appears.
Declining, skipping, cancelling or giving a custom answer never enables the Skill. A later chat,
another Agent or an app restart cannot repeat that prompt. If the preference cannot be saved,
the app skips the question. Regular tools remain available. Users can always add the Skill in
Agent settings. A disabled binding suppresses the offer. Explicit
Skill choices, management requests, child tasks, parallel answers and recovery after restart skip suggestions.

Approving another tool or retrying a failed tool discovery can rebuild the tool plan for the same
live request. The Host keeps the original offer identities and instruction charges in memory for that
request. It checks the current Agent, package ID, revision, personal library, tool availability and
bindings again. A rebuilt plan cannot introduce an unadvertised offer. Reading a guide still
requires a loaded revision in the current authorized scope. These facts expire with the request.

On confirmation, the Skills service checks the Agent, absent binding and package revision again
inside the write transaction. It enables only this Agent's binding and notifies existing readers.
The Host checks access again before loading the instructions in the same turn. A failed refresh
leaves the saved binding intact and reports that the current turn cannot use it. Later turns
use the normal binding and history rules. Users can remove the binding in Agent settings.

## Ownership And Authority

```text
backend/services/skills       sources → package validation → managed installation
backend/data                 installed package facts + Agent binding preferences
backend/ai/agent/host         current eligibility → accepted scope → active instructions
backend/ai/agent/runtime      Pi Durable model history, compaction and tool loop
```

A Skill is an instruction package, not an executable extension. Loading cannot add tools, change
approval, grant OS access, expose credentials, expand MCP access or widen the conversation file
ledger. Existing tool and permission owners remain authoritative. Skill instructions are subordinate
to application policy, Agent instructions and the user's current request. Package acceptance,
instruction access and step execution are separate: a valid package can be installed and read even
when some steps need unavailable tools or a script runtime. Installation never claims that the
whole workflow can execute.

General Skills are separate from the existing bundled plugin guides. Those guides retain their
[plugin module contract](../../../src/backend/services/builtInMcp/README.md#plugin-guides), global
plugin connection ownership and per-turn tool filtering.

## Sources And Package Format

Discovery defaults to CherryIN's public catalog at `https://skills.cherryin.ai`, with paginated
search in popularity order; the app offers no sort choice. Catalog and detail reads never download
packages or require credentials. CherryIN list requests do not filter by the upstream
`mobileSupport` classification (`supported` or `unsupported`), so both kinds of entries are available
through browsing, search, pagination, pasted links and market detail pages. This classification
does not gate discovery, detail resolution, installation or updates, and installed Skills remain
manageable in the library. The app does not maintain a mobile compatibility classifier or allowlist.

CherryIN downloads are ZIP packages, bounded to 32 MiB compressed and expanded, with unsafe paths,
symlinks, collisions and invalid checksums rejected before installation. Resolution discovers up to
256 `SKILL.md` entries and pins their bytes to the archive digest. Each member's canonical CherryIN
URL includes its package-relative entry path in the fragment, so later updates select the same
member. Multi-skill packages require explicit member selection; successful installations survive
other members' failures. Candidate handles expire after 30 minutes and retain at most 64 MiB.

Agent keyword search prefers CherryIN and falls back to skills.sh when no installable listing matches. The
discovery source picker also exposes skills.sh explicitly. Its all-time leaderboard is bounded to
50 listings with install counts. Listings from publishers other than a GitHub `<owner>/<repo>`
cannot resolve to a package and are omitted from skills.sh results. skills.sh pages and
public GitHub repository, directory, raw entry and `SKILL.md` links resolve to GitHub packages;
repositories with multiple Skills return candidates, with a maximum of 20 package directories.
Like desktop, a package's folder name is its declared name and holds one installation. A candidate
from the same origin (a CherryIN entry or GitHub owner, repository and directory) reuses it; a
different package with the same name is refused.

GitHub resolution pins a ref to a commit and acquires the complete package directory, including a
repository-root package when present. Truncated trees, symlinks and submodules are rejected. Sources
must be public and resolvable through their supported interfaces; they use the project HTTP client,
bounded responses and cancellation. There is no script runner; local adaptation edits only entry
instructions after explicit user review.

Packages require UTF-8 `SKILL.md` with leading YAML frontmatter and a nonempty conforming name and
description. A named package directory must match the declared name; root packages use the entry's
declared name. The `yaml` parser reads frontmatter mappings, including block scalars, collections
and nested metadata; malformed YAML and duplicate keys are rejected. Original bytes and unknown
metadata remain in the package. Author, version, tags, license and compatibility notes are extracted
for inspection; declared compatibility notes also accompany loaded instructions.

- `disable-model-invocation: true` excludes a Skill from automatic discovery and loading.
- `user-invocable: false` excludes it from explicit composer selection.
- `allowed-tools` grants no capabilities. Hooks, shell interpolation and execution-context/model
  overrides are rejected.
- Package-relative paths cannot escape the root or collide after case/Unicode normalization, or
  represent both a file and a directory.
- Limits are 200 files, 8 MiB per package, 2 MiB per file, and 24,000 Unicode characters for entry
  instructions. Every file contributes to the SHA-256 manifest and to the content hash, which uses
  desktop's `directory-sha256:` algorithm so one package has the same hash on both clients.

## Package Acceptance And App Limitations

Installation and updates validate the package format, paths, integrity and size. Missing tools,
permissions, model tool calling or script interpreters do not block installation or instruction
loading. Scripts, references, templates and other accepted resources are preserved together.

Limitations compare two fixed things: what the package asks of its host, and what this build of the
app provides. Neither side depends on the user's configuration. A missing permission, web-search
provider, drawing model or plugin connection is the user's to configure, and the
owning tool reports it when a step runs.

- **The package's side** is two stored facts. Its script files come from the accepted manifest:
  shell and Python files anywhere, plus JavaScript, TypeScript, Ruby, Perl and PHP files under
  `scripts/`. Schemas and data kept beside scripts are not counted, and neither are source files
  elsewhere, which are usually templates. Its declared tools are the names in the `allowed-tools`
  frontmatter without their argument patterns, read once from the accepted bytes at installation and
  again on update, then stored in `agent_global_skill.profile`. Prose, mentioned commands and the
  free-text `compatibility` note are never interpreted.
- **The app's side** is a table in `skillCompatibility.ts`. The app runs no package script: `run_js`
  evaluates only code the model writes. For declared tools, the table maps each known desktop tool
  name to the built-in tool that covers it, or marks it as having no counterpart. Names outside the
  table, such as MCP tools, are unknown and never reported.

Reads compare the stored manifest and profile with the app in memory and perform no I/O, so a newer
app build that adds a capability or refines the script rule corrects every installed Skill without
touching stored data. Profiles written by the earlier environment evaluation are read as empty until
the Skill's next update.

The detail and candidate pages state the result as facts — the number of script files the app cannot
run, and the declared tools it does not provide — beside the general execution hint. They never
conclude whether a Skill is usable, and list rows stay free of it. The only other condition the
library, candidate and Agent settings pages report is a missing package, with the instruction to
check for updates.

Limitations describe the app rather than grant or deny access. Binding, global enablement,
invocation policy and readable package bytes determine instruction access. Missing package bytes
exclude a Skill from loading and composer selection; limitations do not. The Agent receives the same
facts with loaded instructions — the number of script files rather than their paths, because this
text shares the instruction budget with the body — and must explain an unavailable capability before
a step that needs it. Reading a script must never be reported as running it.

## Conversation Installation

The main entry is **Sidebar → Skills → More → Add in chat**. It returns to chat with a fresh
draft and a removable built-in `find-skills` reference inside the input, using the same presentation
as plugin references. It uses the current available Agent or the first available Agent as fallback.
A shared composer handoff carries the action exactly as draft content;
its token is the only handoff data in navigation parameters. Opening the draft does not send a
message or install a package. Sending persists the structured `find-and-install` intent on the user
message, including retries. Deleting the reference cancels the installation intent. Rejected sends
retain the reference, successful sends clear the submitted selection, and switching Agents clears it.
The complete app-owned discovery workflow is available when management tools are present,
so no bootstrap package needs to be installed first. The
composer plus menu only selects already installed Skills. Manual discovery is available through
the **Library / Discover** tabs. An empty library has a direct discovery action. Discover opens on
CherryIN's popular list; its source picker switches to skills.sh. Installation from these pages
adds to the library without binding an Agent.

Installed and discovery searches use the shared App Search route, which owns the input, cancellation
and result selection. Discovery search keeps the query when switching sources. A CherryIN detail
page loads metadata first; installation or viewing collection members triggers package acquisition
and inspection. The chat's separate Skills menu uses the same anchored popover as Plugins;
it preserves the keyboard and inserts existing Agent bindings as inline references. Deleting a
reference removes its selection. Submission records both Skill and plugin references against the
final plain prompt, adjusting plugin offsets as Skill link syntax is removed. User messages retain
the same inline icon and name as the input, without a separate selected-Skill or revision caption.
Older messages recover inline names from their selection receipts when no display range was stored.
Skill references display desktop's ToolCase icon beside the name at the input's font size and in its
link color. The plus menu, picker rows and sidebar use the same Lucide icon. Their identity stays in
the editor link. Inline artwork is tagged so the native paste wrapper keeps it inside the text and
does not import it as a file attachment.

The Agent uses two tools. `find_skills` searches CherryIN first with keywords or lists the Skills behind a
URL; it never installs. `install_skill` takes one URL, resolves and downloads it, validates
the package, installs it and enables it for the current Agent in the same transaction. A URL with
several Skills returns their URLs for the model to choose from. Package validation failures return their
reason codes so the Agent can explain them. The built-in reference expresses installation intent and makes
`install_skill` approval automatic; otherwise it asks. Agent approval policy still applies, and
search-only requests do not authorize installation. An existing installation from the same origin
is reused for a new Agent without republishing its files, preserving local adaptations.

## Conversation Authoring

**Sidebar → Skills → More → Create Skill** opens a fresh, unsent draft with a removable
`create-skill` reference. Its structured `create` action uses the same submit, history and retry
contract as discovery. Natural requests to create a reusable Skill or extract a workflow from the
available conversation also use the app-owned authoring instructions. There is no creator package
to install or bind. The workflow uses relevant current context, replaces one-off facts with inputs,
and asks only for consequential missing requirements.

`create_skill` accepts a name, trigger description and complete Markdown body, plus relevant tags,
tool names, additional environment requirements and a user-specified license. The app writes
standard YAML frontmatter: `name`, `description`, `compatibility`, optional `allowed-tools` and
`license`, and string-valued `metadata.author`, `metadata.version` (`1.0` on creation), and optional
`metadata.tags`. The configured user name supplies the author; an unset name is not fabricated.
The full compatibility field stays within 500 characters, including its app-owned statement that
the Skill targets Cherry Studio App in standard mode with a tool-capable model. Version and tags
are also projected into the existing library record. There is no separate preview, save-option
sheet, editor or trial flow. The ordinary Agent tool approval policy applies.

The authoring guidance is the `create_skill` description, so it enters context only with the tool.
The tool is deferred and found through `tool_search`, except for the explicit `create` action,
which offers it upfront. The model takes tool names from the offered and on-demand tools of the
turn and uses their descriptions and schemas for arguments and behavior. Code Mode uses its offered
model-facing name, not the internal `run_js` capability name. For MCP/plugin workflows the model
uses existing discovery to inspect tool definitions and records required services in compatibility.
It selects only tools needed by the workflow for `allowed-tools`, and writes concrete steps,
inputs, result handling, output requirements and checks into the body. Saving validates structure,
not the correctness or execution of model-authored steps. It creates one `SKILL.md`; references to
uncreated support files, fabricated tools and desktop execution assumptions are not part of the
creation contract. The format follows the [Agent Skills specification](https://agentskills.io/specification).

Loading includes the package's environment requirements and declared tool names with its body.
The Agent can then call those tools through its normal execution path when they are available;
`allowed-tools` never enables a disabled capability or bypasses approval. Missing configuration is
reported as a prerequisite rather than solved by widening the Skill's authority.

Generated packages use the existing user-library storage category (`marketplace`) with
`sourceUrl: null`; no new source classification or UI badge is introduced. Their creator is part
of `SKILL.md`. Publication precedes the record transaction, and normal library notifications make
the saved Skill visible. Duplicate names are rejected without overwriting. A retry after a lost
success response therefore cannot create a second package with the same name. Details offer
upstream updates only for packages with a source URL.

Creation never writes Agent bindings or activates the generated instructions. When the user asks
to add a Skill to an Agent, `agent_get` exposes its current bindings and `agent_update` can enable,
disable or remove the requested bindings. Unmentioned bindings remain intact. The normal global
and per-Agent eligibility rules still apply; saving or binding does not add tools or permissions.

## Local Adaptation

When a loaded Skill requires structurally unavailable desktop execution, `adapt_skill` proposes
up to three exact substitutions in the current `SKILL.md` body. It may replace execution with
tools actually exposed in this turn, or remove a passage explicitly marked optional. At least two
thirds of the body must remain untouched. Frontmatter, identity, source metadata, references,
templates and binary resources stay intact. Normalized instruction line endings can be matched
without changing the original bytes outside the edited passages.

The existing `UserQuestionSheet` displays the actual before/after text, reasons, and a notice that
the one local Skill changes for all Agents using it. The tool itself requests this choice through
the Host question port, including in automatic tool approval mode. It does not rely on the model
remembering to ask. The fixed footer offers save-and-continue and keep-unchanged actions directly;
there are no radio options, free-text field or extra submit step. Only pressing the explicit save
action permits saving. Refusal, skipping, free-text-only answers and cancellation leave files
unchanged. The tool rechecks current Agent access and package integrity after the answer; an internal
content-hash comparison in the write transaction rejects concurrent changes instead of overwriting them.

Saving publishes a fully validated package and switches the one current installation atomically,
preserving bindings. It does not create user-managed versions or per-Agent variants. The accepted
scope and the same per-Skill Runtime instruction section are replaced before continuing the original
task. A saved receipt shows the Skill name, outcome and change reasons inline outside the completed
process disclosure, even if the model supplies no explanatory prose. The exact before/after text
remains available in its detail reader. A post-save refresh failure reports inline that saving
succeeded and requests a new message instead of claiming current-turn execution support.

Tool availability and bounded text changes do not prove semantic equivalence. The model must
preserve the core goal, output, data scope, validation and approval rules. Configuration problems,
disabled tools, denied permissions and transient failures are not grounds for permanent deletions.
If a core function has no supported replacement, it must report that limit rather than delete it
and claim success. Explicit upstream updates still replace current local content from its source.

## Persistence And Lifecycle

`agent_global_skill` and `agent_skill` match desktop's columns, defaults and index names. Mobile
writes `source` as `marketplace` for CherryIN, GitHub and generated user-library packages.
Only the current app-owned package is visible from the `builtin` source. The folder name is the
installation key. Mobile has no desktop `namespace` column. An upstream `source_url` lets updates
re-resolve marketplace packages. Local and bundled packages have no upstream URL.
Three mobile columns follow the shared ones: `manifest` lists accepted files for backup completeness and package-local reads,
`profile` holds the tool names the package declares, and
`invocation` lets list queries filter by invocation policy. Installation binds nothing unless
Agent IDs were explicitly supplied; conversation tools supply only the current Agent. Binding
changes preserve unrelated bindings.

Accepted packages live in the selected storage generation beside its database, under
`Data/Skills/<folder_name>/<content hash hex>/`; absolute sandbox paths are never persisted.
Cache staging is disposable. A complete tree is published before the SQLite acceptance transaction
commits. A failed commit leaves an unreferenced tree for cleanup.

Updates follow the original GitHub ref (including an intentionally pinned commit), reacquire and
validate the source before replacing the accepted revision, preserving ID, folder, enablement and
bindings. Rejected updates leave the old package intact. Uninstall deletes the row and its bindings
immediately, like desktop. Superseded and uninstalled bytes remain until next startup so already
prepared turns can finish reading their pinned revisions. Startup reconciliation runs after database
initialization and removes unreferenced revisions and staging. Missing package bytes are reported as
setup required, not as an empty successful installation.

The existing local backup includes the package trees of live installations, and restore activates
them with the database. Missing referenced files block backup instead of producing an incomplete
archive. Package writes and backup capture exclude each other.

Library reads use `/skills` and `/skills/:skillId`; `/agents/:agentId/skills` reads and updates
bindings. Composer search applies binding, global enablement, invocation and package-presence filters before
its public page boundary. Local metadata search uses stable name/ID cursors. Installation and
lifecycle operations belong to `Backend.skills`, separate from the ordinary Data API.

## Runtime And History

The Host resolves installed, globally enabled, bound-enabled and currently eligible packages for this
Agent, reading accepted package snapshots. After a successful conversation install or confirmed
Cherry Office binding, it may append only that ID and exact digest from a freshly checked access
scope. Consented local adaptation may replace an existing entry with its freshly checked current
package. A refresh failure preserves saved changes and reports the Skill unavailable in this
turn. Tools cannot name another Agent or revision, and reads are
limited to paths in the accepted manifest. The model-facing tools are:

| Tool | Contract |
| --- | --- |
| `list_installed_skills` | App-wide installed metadata, including globally disabled and unbound Skills; `mode: count` returns only the total; lists default to 20 compact entries with opt-in descriptions and a 12,000-character serialized-value cap; optional name/description search and exact cursor continuation; does not load instructions or expand the turn scope |
| `list_local_skills` | Unfiltered scoped automatic-invocation metadata, 20 results per page; the model judges task fit from names and complete descriptions; `include_manual` includes manual-only metadata for an explicit inventory request without granting instruction access |
| `load_skill` | Read a complete entry and emit an attributed receipt and resource paths. An offered Cherry Office ID requires explicit confirmation first. Repeat reads recover the body without another budget charge. |
| `list_skill_files` | List package paths after loading or explicit selection |
| `read_skill_file` | Read a package-local text line window; binary content is metadata only |
| `find_skills` | Search CherryIN with skills.sh fallback, or list the Skills behind a supported URL |
| `install_skill` | Validate, install and bind one Skill for this Agent; append it to the turn |
| `adapt_skill` | Review bounded local entry changes in the existing question sheet, save on explicit consent and replace current-turn instructions |

These are application built-ins. Skill metadata, instruction and package file readers are directly
exposed; app-wide inventory, discovery, installation, adaptation and creation tools are deferred and found with
`tool_search` by exact name. When the Agent has no Skill packages, the Skills section keeps only
the inventory, discovery and in-turn installation rules. A search for a generic Skill tool does not describe installed package
availability: use `list_local_skills` for the current Agent's usable inventory, or
`list_installed_skills` for the complete installed library. Pi Durable does not need a desktop
filesystem path; the Host reads the app-managed `SKILL.md` and supplies its body in trusted system
sections while `load_skill` returns a receipt.

The initial catalog retains at most 40 whole name/ID/description entries within a 12,000-character
metadata budget. Descriptions are not individually truncated: their trailing usage conditions must
remain available for model routing. The model compares task meaning with names and complete
descriptions, including across languages, then loads a suitable Skill. A complete catalog is used
directly: listing would return the same entries, so a turn that needs no Skill makes no listing call.
When either bound omits entries, the prompt directs the model to list from the cursor after the shown
entries and follow `nextCursor` until null before concluding that no Skill fits. Listing has no query
or keyword filter and uses the catalog's order, with eligible additions installed during the turn
appended. A new installation still uses `load_skill` to activate instructions and create the
ordinary loading receipt. Manual-only packages cannot be guessed into automatic loading. The composer accepts up to eight eligible Skills and does
not silently create bindings.

The prompt reports the Agent's complete bound/readable package count and its automatic-invocation
subset, even when either is zero, and distinguishes them from the app's installed library and explicit
selections. App-wide inventory questions use `list_installed_skills`: `mode: count` queries the
library total directly, with the same optional search and no package or binding materialization.
Only a complete-list request follows every page. Lists return IDs, names, global enablement,
Agent binding state and invocation flags; descriptions are included only with
`include_descriptions: true`. The 12,000-character budget includes JSON escaping, metadata and
the continuation cursor. A page may contain fewer than `limit` entries; its cursor resumes after
the last returned entry, and only a null cursor completes the list. Descriptions remain complete.
Both modes read the same library service as the Skill page, without package paths or instruction
bodies. These are configuration facts, not proof of execution support or package readability.
Current Agent inventory questions use `list_local_skills`
with `include_manual: true`: `total` is the requested scoped inventory count, `automaticTotal` is its
automatically invocable subset, and `returned` is one page. Complete lists follow `nextCursor` until
null with the same options. This also refreshes inventory after a conversation installation without
loading every package's instructions. Default
automatic discovery and `load_skill` retain the manual-only invocation gate.

Active entry instructions have a 48,000-character aggregate limit and at most 64 entries; oversized
activation fails rather than truncating instructions. Explicit selections and previously active
instructions seed individually replaceable Runtime system sections. A new automatic `load_skill` returns a
trusted Runtime instruction contribution carrying the full body. The Pi adapter commits that contribution to a native
conversation document and renders it through a native prompt section before every model request,
including after compaction or reopening the same working copy. This follows Pi Durable's
[extension-state example](https://github.com/earendil-works/pi/blob/main/packages/durable/test/examples/11-extension-state.ts),
not a dedicated upstream Skill API. The tool result is a compact receipt pointing to the system
instructions; the body is never stored in the transcript. MCP results cannot contribute these
instructions.

The next Host configuration atomically replaces this per-execution document with rebuilt currently
applicable instructions. Old or disabled Skills therefore cannot survive through native document
state. Repeat entry reads return the complete current body without charging the unique activation
budget again. References and templates remain progressive reads via `list_skill_files` and
`read_skill_file`; having already loaded the entry does not forbid reading its referenced files.

On later turns the Host restores active instructions into the system instructions, outside the
history Pi may compact. It reads successful built-in loading receipts and Host-written user
selection metadata from the Cherry transcript, so restoration also works after a working copy is
rebuilt. It loads the Skill's current revision while the Skill stays bound, enabled, eligible and
invocable in the same way; a Skill that no longer qualifies simply stops contributing instructions.
Retry and regeneration resubmit the original message's selections and find-and-install action. The
UI shows automatic loading as **Read Skill** with the Skill name. Its activity details show only the
Skill's name and description; an installation's show its name and source. Neither repeats the
instruction body nor links into the library. The library's
read-only instruction viewer reads the current installed
revision through `GET /skills/:skillId/instructions`, without enabling or executing it. Explicit
selection does not create a synthetic loading call; its inline composer reference already expresses
the user's request.

## First-Version Scope

The current implementation reuses existing load receipts and Host prompt assembly across turns, and
Pi's native document/section extension mechanism within a running execution. Later turns use the
current installed revision; a running turn keeps its prepared package scope except for its own
consented local adaptation. There is no separate
application activation table, session-specific unload protocol, or archive of historical package
files. Tool results keep receipts, not instruction bodies. Remote script execution remains out of
scope.
Backups continue to include live installations and the existing conversation records.
