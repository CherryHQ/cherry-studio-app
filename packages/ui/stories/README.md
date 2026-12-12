# Stories Guide

This directory contains the native Storybook stories for `packages/ui`. Stories stay outside
`src/` so the runtime component tree contains only package code and tests.

## Structure

```txt
stories/
├── components/
│   └── primitives/
│       └── button.stories.tsx
├── foundations/
│   ├── colors.stories.tsx
│   └── showcase.tsx
└── message-parts/
    ├── content.stories.tsx
    ├── loading.stories.tsx
    ├── playground.stories.tsx
    ├── reasoning.stories.tsx
    └── tools.stories.tsx
```

`components/` documents rendered components; `foundations/` documents the design tokens
themselves — colours, type scale, radii — and reads them from the theme with
`useCSSVariable` rather than restating values, so the pages cannot drift from
`packages/design-tokens`. Files that are not `*.stories.tsx` are shared helpers and are not
collected by Storybook.

`message-parts/` is a dedicated top-level Storybook section for debugging structured chat content.
It exercises the public `MessagePart` compound interface with resolved fixture data; application
message schemas and providers remain outside CherryUI.

`Message Parts/Loading` exposes the two live states used before answer content settles: pending
response and running reasoning. Both stories compose the same public components used by chat.

`Message Parts/Playground` renders every public message-part primitive and state together for fast
visual comparison. Disclosure rows remain interactive, so their real detail sheets can be inspected
without leaving the page.

Application schema adapters are exercised separately under `Messages/*`, sourced from
`.rnstorybook/stories/messages`. Those stories use the real application rows and
dispatchers with deterministic in-memory i18n, preference, file, and data providers; they do not
start the production backend.

`Messages/OpenUI` runs two local calculators from `.rnstorybook/stories/openui`. Drag a slider
or edit its number to recalculate the results. Set the coffee price to 5 to exercise the case
where no sales volume covers the fixed cost. **Replay stream** feeds partial Markdown into the
same block renderer. The controls mount when the fence is complete.

For another model, use **Copy prompt** as the system instructions, ask for a different calculator,
then copy its Markdown reply and select **Paste reply**. The story accepts one or more complete
`openui-lang` fences. Each block keeps local values until replaced or unmounted. The app registers
only Mermaid. No model connection, tool calls or chat persistence are required for the stories.

Use kebab-case filenames and import components through the public
`@cherrystudio/ui/components` entry point. Run Storybook from the workspace root:

```sh
pnpm dev:storybook
```
