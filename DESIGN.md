# Design Spec

Rules for visual decisions: where colour comes from, how hierarchy is built, when a surface or border is allowed, and where literal values are still permitted.

Cherry Studio Mobile pairs **pure, crisp monochrome reading surfaces** (ChatGPT / Vercel Geist neutral clarity) with **lightweight floating capsule chrome**, **gentle breathing AI activity moments**, and **physically responsive touch interactions**. Reading stays quiet and legible while interactive controls feel direct, fluid, and unmistakably alive.

Interaction component ownership is in [UI Components](docs/references/ui-components.md). The target
contract for competing tap, long-press, scroll, pan, and text-selection interactions is in
[Interaction And Gesture Arbitration](docs/references/interaction-and-gesture-arbitration.md),
which is currently a design rather than an as-built reference. Router structure and safe areas are
in [Navigation And Insets](docs/references/navigation-and-insets.md). Naming is in
[Naming Conventions](docs/references/naming-conventions.md). Local and remote validation ownership
is in [Testing And CI](docs/guides/testing-and-ci.md).

## Priority Order

When requirements conflict, protect in this order:

1. **Readability and accessibility.** Failing contrast is a bug, not a style preference.
2. **Contract integrity.** No bypassing the token layer, no literal colours.
3. **Theme parity.** Whatever is readable in light must be readable in dark, and the reverse.
4. **Hierarchy.** One primary hero object per screen and one predictable primary interaction zone; keep secondary actions quieter and near the content they affect.
5. **Consistency.** The same interaction looks the same everywhere.
6. **Tactile craft, comfort, and fluidity.** Invest in comfortable, silky-smooth interaction feedback, clear state expression, interruptible transitions, and semantic haptics as baseline mobile quality—yielding only to items 1–5 if they conflict.

Earlier items do not yield to later ones.

## Colour

### Single Source

`packages/design-tokens/` is the only origin of colour. Components never write colour literals.

```
tokens/colors/vercel.css   Palette (background / gray / gray-alpha / blue / green / amber / red)
        ↓
shadcn.css                 32 shadcn role names
product.css                47 Cherry product semantics
        ↓
native.css                 Generated. Never edit by hand.
        ↓
CherryUI internals         className="bg-card text-foreground"  or  useThemeColor('primary')
```

In `src`, select a semantic component role or supply content through a slot. The component in
`packages/ui` chooses the visual treatment, including contrast, pressed state and platform
fallbacks. Apply the following color rules inside the owner.

- Prefer `className`: `bg-card`, `text-muted-foreground`, `border-border-strong`, `bg-primary/10`.
- Use the hook when a colour must be passed as a value to a native prop (`ActivityIndicator color`, Skia, `@expo/ui` `Image color`, `Stack.Screen` options):

```tsx
const scrimColor = useThemeColor('scrim');
const [primary, primaryForeground] = useThemeColor(['primary', 'primary-foreground']);
```

`useThemeColor` takes contract names without the `--color-` prefix. A string returns a string; an array returns a tuple of the same length.

Three shadcn names remain **excluded from either entry point**: `muted`, `accent`, and `accent-foreground`. CherryUI standardizes on unambiguous semantic names: use `secondary` (neutral control/overlay fill) and `muted-foreground` (secondary text), both of which remain public. `heroui-native` has been retired completely — `packages/ui` owns pure React Native + Reanimated + Uniwind primitives directly over the single-source token contract.

### Adding A Token

First answer: **does this role already have a name?** Among the 47 product tokens it usually does. If it genuinely does not:

1. Declare the value in `product.css`, pointing at a palette step (`var(--green-900)`), not an oklch literal — unless it must not follow the theme, see below.
2. Add the name to `CHERRY_PRODUCT_VARIABLE_TOKENS` in [the theme contract](./packages/design-tokens/scripts/theme-contract.ts).
3. Run `pnpm design:build` to regenerate `native.css`, then `pnpm design:check`.
4. If it is worth seeing, add it to `packages/ui/stories/foundations/tokens.ts`.

`check.ts` asserts that the contract list and the generated file agree item by item and in order, that every reference resolves, that there are no cycles, and that `@variant light` and `@variant dark` declare exactly the same variable set. A missing dark value is caught there.

### Literal Colours: Four Exemptions

There is no fifth. A new literal must state in its commit which case it falls under, and register its file with that case in the `colorLiteralAllowlist` of `packages/design-tokens/scripts/check-app-theme.ts` — the check scans `src` and `packages/ui/src` for colour literals and fails on any unregistered file (and on registered files whose literals are gone).

| Case | Examples | Why a token cannot serve |
|---|---|---|
| **Chrome over uncontrolled content** | Image viewer, camera preview, thumbnail badges | The backdrop is a photo — neither a light nor a dark surface. `--constant-black` / `--constant-white` already cover this; **use them instead of adding more** |
| **Artwork** | `logo-palette.ts`, curated artwork/theme palettes | Its colors encode relationships with each other, not semantic UI roles; changing one breaks the image (still paired with light/dark readability checks) |
| **Upstream of the tokens** | Palette generation from a seed, such as the generated background in `brand-fallback.ts` (its foreground uses constant tokens) | Its output *is* the colour decision; reading a token back would be a cycle |
| **Outside the render tree** | `LoggerService` `%c` console styles, build scripts | Never passes through uniwind |

"This colour is fixed by the platform" is **not** on the list. The failure mode of literals is silent divergence: the modal scrim was 40% in one place and 20% in another — two dim levels in one app — until it converged on `--scrim`.

### Control Green, Text Emphasis, And Brand

Mobile follows desktop's neutral-first interface with green action emphasis. These roles are independent:

- `--control-active` is the fixed desktop switch green, `oklch(0.67 0.192 146)` (`brand-600`).
  Switches use it in both themes; the iOS adapter applies it explicitly as the native tint.
  Switch thumbs use `constant-white`. Android and Web add a one-point outline with
  `constant-black/30` over the track so the white thumb has a distinct edge.
- `--primary` uses `--green-900`: dark green in light mode, bright green in dark mode. These
  mode-aware steps preserve readable emphasized text and icons.
- `--primary-foreground` uses `--background-100`: white on the light-mode green, black on the dark-mode green.
- `--brand` is the fixed Cherry logo red (`#ff5757`), reserved for brand artwork. Actions, selections,
  links, and tool mentions must not consume it.

Community identity has two artwork variants: `assets/icon-light.png` (red) and `assets/icon-dark.png`
(the existing dark-mode mark). Reuse their original artwork, including on background-activity
surfaces, with downsampled derivatives sized for platform limits. Artwork fidelity does not require
identical file bytes or launcher-size bitmaps. Never substitute the legacy cherry-and-leaf logo or
tint the app mark with action or status colors. The black Dynamic Island uses the dark variant;
other full-color surfaces choose the variant for their own background. Android's mandatory
monochrome notification mask remains
system-rendered. Its accent is `#C74444`, `brand` red darkened below Android's 0.179 luminance
threshold: on a lighter accent the system draws the mask black instead of the app icon's white. Do not repeat the app logo in the
notification's large-icon content slot.

Enterprise profiles use the official blue desktop artwork in `assets/enterprise-logo.png`.
App-shell `branding` selects it on sign-in, account and About surfaces. The launcher icon, native
splash, notification and Live Activity artwork stay unchanged.

Use `control-active` for switch fills, `primary` for emphasized actions and adjustable progress,
`link` for links and tool mentions,
and neutral `secondary` / `border-selected` for ordinary selection. Default primary buttons use high-contrast neutral ink (`bg-foreground` / `text-background`).

Mobile currently exposes no custom action-color setting. Keep defaults in the token package;
introduce runtime color inputs together with a real setting and its paired foreground.

### Contrast

Body text (`text-sm` / `text-base`, including semibold) needs **4.5:1**. Graphics and borders need **3:1**.

Check the actual foreground/background pair before choosing. The desktop switch uses `brand-600`,
independently of the `#00b96b` theme preference. The fixed control green is not a text color;
Mobile retains the mode-aware green emphasis step for `primary`. Control position and accessible
state also communicate on/off and progress. Logo artwork is not a substitute for readable content.

### The Gray Ramp Is Not Monotonic

Geist's ramp is deliberately non-monotonic; aligning tiered roles by step number inverts the hierarchy in light mode:

- Light: `gray-400` is **lighter** than `gray-300`
- Light: `gray-alpha-400` (.08) is **weaker** than `gray-alpha-300` (.1)
- Dark: `gray-alpha-800` (.47) is **weaker** than `gray-alpha-700` (.54)

The four border tiers therefore skip 300/400 and use 100/200/500/700. **Pick steps by measured luminance, never by number.**

### Monochrome First

Neutral by default. Colour appears only when it carries information — status (success / warning / error / info), selection, brand. Do not turn a number green because it is good news, and do not use colour fields to partition a layout.

Always pair colour with a non-colour cue. Icon shape, wording, or position must convey the same thing on its own.

## Typography

The scale is `sizeSequence` in `packages/ui/src/utils/typography-scale.ts`, 13 steps. The first nine adopt VBG size/leading pairs verbatim:

| Step | Value | Role |
|---|---|---|
| `text-xs` | 13 / 18 | Label, metadata |
| `text-sm` | 14 / 20 | Compact |
| `text-base` | 16 / 24 | Body |
| `text-lg` | 18 / 28 | Lede |
| `text-xl` | 20 / 26 | Subsection |
| `text-2xl` | 24 / 32 | Section |
| `text-3xl` | 32 / 40 | Title |
| `text-4xl` | 40 / 48 | Page title |
| `text-5xl` | 48 / 56 | Display |
| `6xl`–`9xl` | 60 / 72 / 96 / 128 | No assigned role; original values kept |

**This array is also the accessibility ladder.** `resolveTypographyScale` implements FontSizeStep 0/1/2 by shifting the index, so the sequence must stay monotonically increasing and "+1 step" must remain "the next size up". Editing it changes accessibility behaviour. **Editing the CSS does nothing — edit the array.**

Three weights only (`pnpm lint` blocks numeric literals): `font-normal` (400), `font-medium` (500), `font-semibold` (600; `font-bold` remaps here).

`font-mono` (Geist Mono) is for code, commands, paths, raw tokens, timestamps, and short identifiers. **Never set a full sentence or an entire table in mono.** The font is embedded at build time by the expo-font plugin in `app.json` — changing fonts requires a `prebuild` and a native rebuild; a Metro reload will not show it.

Build hierarchy with typography first, then spacing, and only then surfaces. Peer elements share role, size, weight, and leading: **do not restyle one because its string is longer or its number is larger.**

## Shape And Spacing

Radius derives from `--radius` = 8px (`rounded-sm`..`rounded-4xl` in `build-native-css.ts`, plus the four hairline steps `rounded-4xs`..`rounded-xs`). `pnpm lint` rejects numeric `borderRadius` literals; extend the scale rather than bypassing it.

Spacing uses the default Tailwind scale, which already matches the intended 4/8/12/16/20/24/32/40/48/64 with no conversion.

Every gap has exactly one owner: if the container sets `gap`, children do not add their own margins. Fixing an awkward gap means changing the grouping or the owner, not adding a one-off margin.

## Surfaces And Borders

The interface is one continuous surface by default. **A surface or border must earn its place** — expressing selection, interactivity, a warning, or grouping that spacing, alignment, typography, and density cannot convey. Settled surfaces stay still (**Rest = Silent**); remove repeated headings, decorative badges, filler copy, and redundant feedback while preserving the primary anchor and action cues.

Do not wrap every section in a card or nest cards. The four border tiers (`border-subtle` < `border` < `border-strong` < `border-selected`) are monotonic in both themes; choose by meaning, not by eye.

In dark mode, temporary drawers use `sidebar` above `background`, and bottom sheets use `popover` with a `secondary` overlay and matching sheet footer fill. Scroll fades match their host surface. A full-screen single-image stage (such as the painting template stage) may blur that image behind a `background` scrim so `foreground` text stays readable; do not put it behind lists, forms, or other screens.

A personal photo is optional on the chat canvas. Keep the default plain. In a new chat,
protect the greeting and controls with the current light or dark surface. When the first message
appears, keep the same photo and crop faintly visible throughout the conversation, including
behind long replies. Preserve the local fills of bubbles and code blocks. Sheets, forms, shared
transcripts and exports keep their own backgrounds. Use a single native sampling target for the
scrolling content, with header and composer outside it. Keep a solid fallback and respect reduced
transparency without changing the saved photo.

#### Optical Material Contract

Floating chrome and overlays use platform-native optical `Surface` (`GlassView` / `GlassContainer` on iOS 26+, hardware `RenderNode` + AGSL `LiquidGlassSurfaceView` on Android API 31+, and semantic opaque fallbacks elsewhere). Transient interactive GPU lenses (`GlassLens` on `BottomTabBar`, `Switch`, `Slider`, and `SlideToConfirm`) and active AI focal slots (`Composer`, `Voice`, `Active Thinking`, `Attention Frame`) follow:

- **Theme parity.** Light uses restrained refraction and multiply-safe highlights to avoid white clipping; Dark uses controlled emission preserving **4.5:1** text (**3:1** graphics) contrast.
- **Zero-Cost Default & Accessibility Degradation.** Mount zero Skia canvases on settled rows, at rest, or under `Reduce Motion` / `Reduce Transparency`, with zero idle redraw loops.
- **Active Energy Signal.** `Composer → Voice → Thinking → Settled quiet prose` — each stage yields as the next takes over.

### Floating Chrome And Capsule Affordances

High-frequency mobile controls — composers, primary action triggers, mode pills, and floating
return-to-bottom buttons — prefer generous capsule radii (`rounded-full`, `rounded-3xl`,
`rounded-4xl` from the token scale) floating over scrolling content with soft scroll fades and
restrained elevation or supported iOS glass, rather than boxy web-form rectangles or heavy divider
lines.

### AI Activity Moments (Bounded Atmospheric Exception)

Primary reading surfaces, forms, settings, and settled prose stay calm and free of gratuitous
visual noise. While protecting that quiet primary path, Agent surfaces are encouraged to invest in
expressive visual and motion feedback whenever it improves state clarity, responsiveness, or
perceived interaction comfort—for example:

- empty-chat welcome anchors that settle cleanly to rest while idle;
- active Agent status, reasoning, tool execution, pending user actions, and completion feedback;
- live voice listening and waveforms; and
- image, media, or artifact generation.

Expressive treatments remain scoped so they never compete with active reading, maintain **4.5:1** text (**3:1** graphics) contrast in both themes, and stay static under Reduce Motion.

## Motion

Motion is part of interaction craft, not idle decoration. While primary reading and core flows stay
calm, purposeful motion should make cause and effect legible, preserve spatial and state continuity,
communicate active Agent states clearly, and make interactions feel comfortable, natural, and
silky-smooth.

The product contract describes behavior rather than a platform-specific effect. The implementation
owner adapts that contract to the target environment, input method, component, content, distance,
and interaction frequency. Prefer established environment behavior and native primitives when they
satisfy the contract. Supported environments keep the same interaction meaning without being
forced into identical choreography.

When an interaction uses motion, that motion must be:

- **Comfortable and silky-smooth.** Easing, springs, and rhythm feel natural and effortless—never
  stiff, jarring, sluggish, or fatiguing across repeated use.
- **Responsive.** The interface responds as the causing action begins; motion never hides latency or
  delays the result.
- **Continuous.** While motion is running or being interrupted, visual state and velocity do not jump
  unexpectedly.
- **Interruptible.** A new action can take control immediately from the current visual state rather
  than waiting for an animation to finish.
- **Proportionate.** Distance, duration, emphasis, and repetition match the size, frequency, and
  importance of the change.
- **Adaptable.** User preferences and environment capabilities may reduce, replace, or remove
  motion. The resulting experience remains complete, understandable, and operable.
- **Performant (60fps floor, high-refresh scaling).** Every interactive effect and animation must
  sustain **at least 60fps** on supported hardware and scale cleanly to the display's full native
  refresh rate (**90Hz / 120Hz+**) on high-performance devices without artificial throttling. Dropped
  frames, micro-stutter, delayed feedback, and discontinuities are defects.

### Motion Vocabulary & Choreography

| Tier / Interaction | CherryUI primitive | Motion token | Semantic haptic frame | Reduce Motion fallback |
|---|---|---|---|---|
| **Tactile** (`~100–140ms`) | `TactilePressable` / `Button` | `pressMotion` | Optional `selection` or `light` on commit | Immediate pressed state without scale |
| **Morph** (in-place swap) | `MorphSlot` | `spring.morph` + `duration.fast` | Optional haptic on initiating commit | Instant swap in the same slot |
| **Spatial** (anchored drawer) | `AnchoredDrawer` | `spring.settle` | Optional `light` on committed toggle | Immediate reveal/collapse at anchor |
| **Spatial** (detent gesture) | `SlideToConfirm` | `spring.settle` + `velocity` | One `medium` at confirming detent | Direct confirmation button |
| **Ambient** (active progress) | Focal slots | `ambientMotion` | Silent | Static indicator without optical canvas |
| **Ambient** (pending response) | `MessagePart.Pending` | Desktop dot loop (875 ms, middle dot delayed by half a cycle) | Silent | Static dots |

Direct manipulations (sheet/drawer drags, keyboard progress) track displacement on the UI thread, inherit release `velocity`, and yield mid-flight to new gestures. Repeated motion pauses offscreen or in the background and never competes with reading or obscures causality.

### Implementation Guardrails

`pnpm lint` enforces shared `@cherrystudio/ui/motion` tokens, `scheduleOnRN`, implicit native Reanimated deps, Reduce Motion handling, UI-thread transforms (`no-layout-animated-style`), and `no-press-in-trigger` haptics. Beyond lint:

- Prefer translation for moving overlays. CherryUI owns reusable layout clips and in-flow keyboard
  spacing (`KeyboardSpacer`). When product content must reflow or clip to a measured boundary,
  explain the constraint on the individual animated property.
- Use `Button` for actions and `TactilePressable` for custom targets. Sidebar controls use
  `Drawer.Button` so the drawer pan can cancel pending taps.
- Run animations on the UI or GPU thread (`>= 60fps`, scaling natively to `90Hz / 120Hz+` without fixed caps).
- Never start entrances from `scale(0)` (enter from `~0.9–0.96` with `opacity: 0`), and never slide peer tabs (preserve spatial equality).
- Document custom non-shared motion treatments (purpose, trigger, owner, interruption, reduced-motion result) beside the owning component.

### Haptics

Use semantic intents from `@cherrystudio/ui/haptics` (`selection`, `light`, `medium`, `threshold`, `send`, `complete`, `attention`, `success`, `warning`, `error`): trigger on the exact commit or detent frame (never `onPressIn`, passive scroll, or unprompted entrances), rely on hardware-tiered motor adaptation (`linear` / `rotor` / `none`) instead of device checks at call sites, and always pair with standalone visual/accessible cues. See [Haptics System](docs/references/haptics-system.md).

## Icons

General-purpose UI icons are SVG components adapted by `@cherrystudio/app-icons`. Import each icon from its deep path, for example `@cherrystudio/app-icons/icons/check`; the package root exports types only so Metro never traverses the complete icon set. In `className`, `size-*` sets the dimensions and `text-*` sets the stroke or fill color; explicit `size`, `width`, `height`, and `color` props win over `className`.

Long-tail utility icons wrap `lucide-react-native/icons/*` via `createIcon(...)` under `packages/app-icons/src/icons/`. Core high-frequency product glyphs that require bespoke geometry or filled active variants also live as deep-imported SVG components under `@cherrystudio/app-icons/icons/*`. Do not add icon barrels, native glyph registries, icon fonts, or general-purpose generated PNG/WebP variants. Native iOS controls have one narrow image-only exception: header buttons and menus use 18pt template derivatives in `assets/header-toolbar`, generated by `scripts/generateHeaderToolbarIcons.ts`. Keep the original geometry and let UIKit apply theme tint. Use Cherry product icons when adopting native controls. Provider and model brands, avatars, logos, charts, and content images remain image assets rather than UI icon components.

### Icon Usage, Hierarchy, And Action Bars

- **Icon-only vs icon + label.** High-frequency toolbar and composer actions may be icon-only when
  paired with a localized `accessibilityLabel` (and tooltip or menu context where supported).
  Unfamiliar, destructive, or ambiguous actions pair with visible words; provider and model brands
  keep their authentic brand artwork rather than generic operation icons.
- **Two-tier icon hierarchy and dual-state clarity.** Core high-frequency product glyphs (chat
  composer, drawer, new chat, thinking and search toggles, primary message actions) establish a
  warm, rounded, optically balanced voice with generous touch targets (`>= 44pt` / `48dp` via
  padding or `hitSlop`) and unmistakable active/selected differentiation — using a filled glyph
  variant or a contrasting token-backed capsule fill rather than a slightly darker gray outline.
  Long-tail utility screens continue using deep-imported Lucide adapters.
- **Concise action bars.** Keep inline message action bars light and breathable (3–4
  highest-frequency actions) and place secondary or power actions in contextual menus.

Icons are not decoration. Do not place them in coloured tiles and do not add them to fill space. Prefer words where words are clearer. The More launcher cards are a narrow artwork exception: they reuse Desktop's curated light/dark Launchpad app icons inside the existing cards while the bottom dock, vertical rail, and wide rail keep monochrome dual-state glyphs.

## Rejected

None of the following is accepted:

- **Hardcoded colours**, unless registered in `check-app-theme.ts` under one of the four exemptions.
- **Shipping a visual change verified in one theme only.**
- **Patching weak hierarchy with a border.** Unclear hierarchy is a typography and spacing problem; a border only hides it.
- **Stock AI decoration or unbounded gradients, purple-blue washes, halo glows, stacked frosted cards, faux depth, or skeuomorphic paper.** Narrow exceptions are labelled continuous data scales, blurred painting stage backdrops, and [AI Activity Moments](#ai-activity-moments-bounded-atmospheric-exception).
- **Dead touch targets or redundant toasts for visible in-place outcomes.**
- **The same role holding different values in different files.** Converge on one token.
- **"Desktop has it" as a reason.** Align serialized shapes (part JSON, DB schema, DTOs); interaction and visuals may diverge. See [Universal Package](docs/references/universal-package.md).
- **Working around static checks (`check.ts` or `pnpm lint`).** Fix the root cause.

## Gates

Token changes:

```bash
pnpm design:build          # regenerate native.css
pnpm design:check          # contract + app theme + icons
```

Any visual change:

```bash
pnpm typecheck:app
pnpm test:app -- <pattern>  # affected suites only
pnpm lint
pnpm format:check
```

Before requesting review, run targeted tests and `pnpm check:changed` as described in
[Testing And CI](docs/guides/testing-and-ci.md#before-requesting-review). Follow
[Git Workflow](docs/guides/git-workflow.md#pull-request-lifecycle) for PR readiness.

**Plus: look at it in both light and dark on a device or simulator.** Structural verification is not the same as having seen it — contrast, hierarchy, and how a colour reads against real content only show up on screen.

`pnpm design:sync` syncs icons only. `packages/design-tokens/src/styles/` and [the theme contract](./packages/design-tokens/scripts/theme-contract.ts) are mobile-owned in both names and values: no token name is ever serialized between the two apps, so there is no contract to align — only a presentation layer that would diverge. Restoring the sync would reinstate every deleted name.

## Seeing The Current State

The Storybook `Foundations/*` stories render the full palette, semantic groups, surface/foreground pairs, the type scale, weights, radii, and border tiers on device. After changing a token, look there rather than reading CSS.

`packages/ui/stories/foundations/tokens.ts` holds the list those stories read, and `__tests__/tokens.test.ts` checks it against the build output — a misspelled name does not throw at runtime, it just renders a placeholder, and that test is the only thing that catches it.
