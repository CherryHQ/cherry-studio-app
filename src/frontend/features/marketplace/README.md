# Marketplace (Skills & Agent Market)

Skills (`/skills`) and Agent Market (`/agent-market`) are split into separate top-level modules.

- `/skills` owns Skill discovery and the local library preview; `/skills/library` owns installed Skill
  management; `/skills/browse` shows paginated results for one discovery source; Skill details and
  candidate/import URLs retain their existing routes.
- `/agent-market` owns Agent template discovery; `/agent-market/browse` shows all templates in one
  category; `/agent-market/:templateId` shows one template's details and creates an Agent from it.

## Screen

The page groups the library and discovery sections in one scroll surface.

1. The shared `InlineSearch` appears below the title, using the Agent list's layout. Typing shows
   market results and clearing restores the browse view.
2. On Skills (`/skills`), My Skills (`MarketplaceSkillLibraryPreview`) shows up to four entries from
   the local library query above the discovery sections; its title opens `/skills/library` and
   carries the source conversation identity.
3. Discovery sections preview each collection with up to three rows per column. If a collection has
   more entries, its title opens the corresponding `/browse` route with the full list.

CherryUI `Catalog` shows unframed entries in one column. When usable width after safe-area
insets exceeds the reading width, two columns use individual cards. The entire entry opens
the same destination in both presentations.
`Catalog.Entry` shows a 48-point rounded mark, a one-line name and up to two lines of purpose. Skills use
the shared tool-case glyph in both the market and My Skills. Templates use their emoji or initial.
Sections and lists own the row gutter.

Loading, empty and failure states use `ContentState` in place of a section's rows or a list's
content. Empty libraries and collections use the shared collection illustration. Searches with no
matches use the shared search illustration.

## Skills

`skills/useSkillDiscovery` owns one source's browse or search results. Queries settle for 300 ms
before a remote request. The screen previews CherryIN and skills.sh as sections over the same query.
A pasted CherryIN, skills.sh or GitHub link replaces the sections with that package's results. The
browse page pages CherryIN on scroll and offers Retry when a page fails. Selecting a result opens
the existing CherryIN detail or candidate inspection workflow.

## Agent Market

Without a query, templates preview by category in category order; a template appears under each of
its categories and one without a category under More. A query lists every match in one virtualized
list. The shared `frontend/data/agentTemplates` query reads the saved catalog before refreshing it.
A failed refresh keeps saved templates usable with a quiet Retry note; first use without a snapshot
shows loading or a retryable failure. No full template catalog ships in the application bundle.

A row opens `/agent-market/:templateId` with the browsing language. The page shows the mark,
name, categories and purpose, then the complete instructions in the shared Markdown reader with
native selection. The header's Copy action preserves the exact original prompt, including line
endings. The fixed footer holds the page's single primary action.

The detail footer opens `/agents/new` with only `templateId`, `templateLanguage` and
`startChat=true`. The existing editor resolves that identity, waits for
catalog content, then seeds name/instructions once and displays the emoji. The draft keeps its
selected content through background updates, language changes and remote removals. It retains its
model, mode, approval and MCP controls, with a fixed Create and start chatting footer for template
drafts. Provider setup retains the template identity in its return URL. Invalid template IDs show
an unavailable state.

Catalog provenance, regional sources and snapshot policy live in
[`backend/services/agentTemplates`](../../../backend/services/agentTemplates/README.md). Templates copy content;
they never create tools, bindings or model configuration.
