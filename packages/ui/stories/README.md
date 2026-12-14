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
    ├── streaming-replay.ts
    ├── streaming.stories.tsx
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

## Streaming replay

Open `Message Parts/Streaming → Replay` in the development client. Keep the phone in portrait
and light mode, hide overlays and leave the viewport at the top. Three alternating pairs of
plain and mixed Markdown documents mount independently. Each starts with about 20,000 UTF-16
code units, waits 1.5 seconds, appends 40 paragraphs at least 50 ms apart and finishes.
The content uses the chat renderer without a network request or list auto-follow.

Compare runs on the same device with the same recording method. The on-screen columns show
time to the first positive content height (`ms`), height changes since appends began (`N`),
95th percentile and longest intervals between changes including the append window boundaries
(`p95` and `max`, ms), JavaScript animation-frame gaps over 50 ms (`>50`), height reductions
(`shrink`) and final height. Layout callbacks can coalesce. They do not time visible pixels
or the first model token. JavaScript frame gaps do not measure display frame rate.

The component tests use the same input. They check the complete text at each append, preserve
the first view and cap the cumulative renderer input after the initial mount at 200,000 UTF-16
code units per case, including finalization. To print the measured counts, run

```sh
STREAMING_METRICS=1 pnpm test:app --runInBand --watchman=false --runTestsByPath \
  packages/ui/src/components/markdown-text/__tests__/markdown-text.test.tsx \
  packages/ui/src/markdown/__tests__/split-streaming-prose.test.ts \
  scripts/__tests__/measureStreaming.test.ts
```

For a visual check, start a screen recording before opening the story and stop after the sixth
result appears and the stripe disappears. Keep only one replay in the recording. Run

```sh
pnpm exec tsx scripts/measureStreaming.ts /path/to/replay.mov
```

The command uses FFmpeg from `PATH` or the executable specified by `FFMPEG`. Cyan marks prose
and magenta marks mixed content. Stripe width distinguishes the initial load, appends and finish.
The analyzer compares row darkness in a fixed band below the stripe with the last frame of each
case. `firstMs` measures time from the stripe appearing to 90% overlap with that reference.
Later frames below 10% of reference darkness count as blanks. Other frames below 80% overlap
count as unstable. The command returns a nonzero exit status for either flag, content that only
becomes visible at finalization (`lateContent`) or an incomplete capture. Missing phases and
insufficient samples are inconclusive. A clean sample cannot rule out
a single line fading, a dropped recording frame or flicker outside the measured band.
