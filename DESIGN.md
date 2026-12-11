# Design Spec

Rules for visual decisions: where colour comes from, how hierarchy is built, when a surface or border is allowed, and where literal values are still permitted.

Cherry Studio Mobile pairs **warm, calm monochrome reading surfaces** with **lightweight floating capsule chrome**, **gentle breathing AI activity moments**, and **physically responsive touch interactions**. Reading stays quiet and legible while interactive controls feel direct, fluid, and unmistakably alive.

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
4. **Hierarchy.** One primary object per screen; the eye knows where to start.
5. **Consistency.** The same interaction looks the same everywhere.
6. **Tactile craft, comfort, and fluidity.** While keeping primary reading and core workflows calm and uncluttered, actively invest in comfortable, silky-smooth interaction feedback, clear state expression, interruptible transitions, and semantic haptics as baseline mobile quality rather than optional ornament—yielding only to items 1–5 if they conflict.

Earlier items do not yield to later ones.

### One Hero + One Primary Interaction Zone

Give each screen one focal object and one predictable place for its main interaction. In chat,
the transcript is the focal object and the composer is the primary interaction zone. Keep
secondary actions quieter and near the content they affect.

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
components                 className="bg-card text-foreground"  or  useThemeColor('primary')
```

Two ways to take a colour, and only two:

- Prefer `className`: `bg-card`, `text-muted-foreground`, `border-border-strong`, `bg-primary/10`.
- Use the hook when a colour must be passed as a value to a native prop (`ActivityIndicator color`, Skia, `@expo/ui` `Image color`, `Stack.Screen` options):

```tsx
const scrimColor = useThemeColor('scrim');
const [primary, primaryForeground] = useThemeColor(['primary', 'primary-foreground']);
```

`useThemeColor` takes contract names without the `--color-` prefix. A string returns a string; an array returns a tuple of the same length.

Three shadcn names are **HeroUI-reserved and not part of either entry point**: `muted`, `accent`, and `accent-foreground`. HeroUI 1.x uses `accent` for its brand role and `muted` for its secondary-text role, so the app host remaps `--color-accent` and `--color-muted` in `global.css`. The contract variables stay declared for the HeroUI bridge, but there is no `bg-muted` / `bg-accent` utility and `useThemeColor` rejects the names at typecheck. For the meanings Cherry intends, use `secondary` (overlay fill) and `muted-foreground` (secondary text), which remain public.

### Adding A Token

First answer: **does this role already have a name?** Among the 47 product tokens it usually does. If it genuinely does not:

1. Declare the value in `product.css`, pointing at a palette step (`var(--green-900)`), not an oklch literal — unless it must not follow the theme, see below.
2. Add the name to `CHERRY_PRODUCT_VARIABLE_TOKENS` in `scripts/theme-contract.ts`.
3. Run `pnpm design:build` to regenerate `native.css`, then `pnpm design:check`.
4. If it is worth seeing, add it to `packages/ui/stories/foundations/tokens.ts`.

`check.ts` asserts that the contract list and the generated file agree item by item and in order, that every reference resolves, that there are no cycles, and that `@variant light` and `@variant dark` declare exactly the same variable set. A missing dark value is caught there.

### Literal Colours: Four Exemptions

There is no fifth. A new literal must state in its commit which case it falls under, and register its file with that case in the `colorLiteralAllowlist` of `packages/design-tokens/scripts/check-app-theme.ts` — the check scans `src` and `packages/ui/src` for colour literals and fails on any unregistered file (and on registered files whose literals are gone).

| Case | Examples | Why a token cannot serve |
|---|---|---|
| **Chrome over uncontrolled content** | Image viewer, camera preview, thumbnail badges | The backdrop is a photo — neither a light nor a dark surface. `--constant-black` / `--constant-white` already cover this; **use them instead of adding more** |
| **Artwork** | `logoPalette.ts`, curated artwork/theme palettes | Its colors encode relationships with each other, not semantic UI roles; changing one breaks the image (still paired with light/dark readability checks) |
| **Upstream of the tokens** | `brandAvatarStyles.ts`, which picks ink by luminance | Its output *is* the colour decision; reading a token back would be a cycle |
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
and neutral `secondary` / `border-selected` for ordinary selection. Default buttons remain neutral.
HeroUI's `accent` adapter follows `primary`; the underlying Shadcn `accent` remains a neutral overlay.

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

Three weights only: `font-normal` (400), `font-medium` (500), `font-semibold` (600). `font-bold` is remapped to 600 and is identical to `font-semibold`; semibold is the heaviest role in the system. Never write a numeric `fontWeight`.

`font-mono` (Geist Mono) is for code, commands, paths, raw tokens, timestamps, and short identifiers. **Never set a full sentence or an entire table in mono.** The font is embedded at build time by the expo-font plugin in `app.json` — changing fonts requires a `prebuild` and a native rebuild; a Metro reload will not show it.

Build hierarchy with typography first, then spacing, and only then surfaces. Peer elements share role, size, weight, and leading: **do not restyle one because its string is longer or its number is larger.**

## Shape And Spacing

Radius has one source: `--radius` = 8px. `rounded-sm` through `rounded-4xl` are all derived in `build-native-css.ts` as `calc(var(--radius) * n)`. The four sub-pixel hairline steps (`rounded-4xs` … `rounded-xs`) are the exception — they are not on the scale and are authored individually.

**Never write a numeric `borderRadius`.** A new step means changing a multiplier, not bypassing the system in a component.

Spacing uses the default Tailwind scale, which already matches the intended 4/8/12/16/20/24/32/40/48/64 with no conversion.

Every gap has exactly one owner: if the container sets `gap`, children do not add their own margins. Fixing an awkward gap means changing the grouping or the owner, not adding a one-off margin.

## Surfaces And Borders

The interface is one continuous surface by default. **A surface or a border has to earn its place** — it must express selection, interactivity, a warning, or a real grouping that spacing cannot convey.

Reach for them in this order: spacing → alignment → typography → density → and only then borders and surfaces.

Do not wrap every section in a card, and never nest cards. The four border tiers (`border-subtle` < `border` < `border-strong` < `border-selected`) are monotonic in both themes; choose by meaning, not by eye.

In dark mode, temporary drawers use `sidebar` above the page's `background`. Shared bottom sheets
use `popover` with a neutral `secondary` overlay, matching the raised menu surface. A fine edge
reinforces separation. Scroll fades match their host surface, and sheet footers inherit the sheet's
fill so they do not fall back to the page's black background.

A full-screen stage that presents one image at a time, such as the painting template stage, may use
that image as its backdrop: heavily blurred and covered by a `background` scrim so `foreground` text
stays readable in both themes. The colour is the content's own, not decoration; do not put it behind
lists, forms, or other screens.

### Visual Blacklist & Material Aesthetics Lineage

Avoid stock AI decoration such as purple-blue gradient washes, halo glows, and stacked frosted
cards. Use Apple's Liquid Glass as a reference for restrained floating chrome with a legible edge,
and Braun industrial design for matte reading surfaces and clear controls. **Rest = Silent.**
Settled surfaces stay still and reserve optical effects for purposeful layers.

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

Expressive treatments remain scoped so they never compete with active reading, maintain at least
**4.5:1** contrast for foreground text (**3:1** for graphics) in both light and dark themes, and
provide a clean static presentation under Reduce Motion.

### Visual Noise Purge

Remove repeated headings, decorative badges, filler copy, and feedback that repeats a visible outcome.
Merge related groups and reduce competing type weights, borders, fills, and movement. Preserve the
primary focal point and the labels and state cues the user needs to act.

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

### Four-Tier Motion Vocabulary

Cherry Studio Mobile aims for a warm, fluid, unhurried feel across four motion tiers:

1. **Tactile (`~100–140ms` perceived).** Immediate `press-in` feedback (`scale ~0.97` and subtle
   surface response) on pointer down, with soft spring recovery on release or cancellation; never
   waits for `onPress` to react.
2. **Morph.** In-place role and state transitions — such as voice ↔ send ↔ stop, copy ↔ check, chip
   activation, and anchored morph menus — using warm springs or smooth cross-fade and scale so
   changing controls read as one continuous object (see the composer `+` morph menu in
   [Composer README](src/frontend/components/Composer/README.md) and primary slot transitions).
3. **Spatial.** While a finger or system keyboard controls a surface, derive its position directly
   from the gesture displacement or native keyboard progress on the UI thread. After release, a
   sheet or drawer can settle to its snap point with a critically damped spring that inherits the
   release velocity. Programmatic transitions such as composer expansion and send-to-top anchoring
   also yield to a new gesture from the current position.
4. **Ambient.** Calm, breathing loops for pending, thinking, voice, and generation states that yield
   immediately once content arrives, pause offscreen or in the background, and degrade to static
   indicators under Reduce Motion.

Repeated motion is reserved for communicating active progress or another changing state. It pauses
when inactive and has a nonmoving presentation. Reject motion that competes with content, attracts
attention without conveying new information, replays needlessly during frequent actions, obscures
causality, or moves an interaction target unpredictably.

### Implementation Guardrails

- Drive interactive animations on the UI or GPU thread (Reanimated worklets, Skia, or native
  drivers) rather than React state or JS timers, preferring `transform` and `opacity` so motion
  holds **>= 60fps** and scales seamlessly to 90Hz/120Hz+ displays.
- Never cap interactive transitions to a fixed lower frame rate on high-refresh hardware; when an
  artwork treatment uses intentionally stepped frames, keep its host motion, transforms, and touch
  response running at the device's full native refresh rate.
- Avoid animating layout dimensions (`width`, `height`, `margin`, `padding`, `gap`) unless clipped
  or measured off the animation's critical path.
- Never start entrances from `scale(0)`; enter from subtle scale (`~0.9–0.96`) with `opacity: 0`.
- Never slide peer tabs; tab switches preserve spatial equality rather than implying depth.

Use the shared motion vocabulary (`@cherrystudio/ui/motion`) for reusable behavior. A custom motion
treatment documents its purpose, trigger, ownership, interruption behavior, and reduced-motion result
beside the component or interaction that owns it. Exact implementation and target-specific
adaptation remain with that owner.

### Haptics

Use the shared CherryUI semantic haptic intents from `@cherrystudio/ui/haptics` (`selection`,
`light`, `medium`, `success`, `warning`, `error`) under three rules:

1. **Fire on the exact causal frame.** Trigger on commit or detent — never on `onPressIn` (where
   scroll cancellation could misfire) and never after an animation settles.
2. **Sparse and user-caused.** Never fire per frame, on passive scroll, or on unprompted entrances;
   any future streaming pulse must be opt-in and heavily throttled.
3. **Never the sole cue.** Visual and accessible cues must stand alone when system haptics are
   disabled or unavailable on hardware.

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

Icons are not decoration. Do not place them in coloured tiles and do not add them to fill space. Prefer words where words are clearer.

## Rejected

None of the following is accepted:

- **Hardcoded colours**, unless the change falls under one of the four exemptions and says so in the commit.
- **Ternaries whose branches are identical** — `isActive ? 'text-foreground' : 'text-foreground'`. Either make it differ or delete it along with the prop that feeds it.
- **Shipping a visual change verified in one theme only.**
- **Patching weak hierarchy with a border.** Unclear hierarchy is a typography and spacing problem; a border only hides it.
- **Unbounded decorative gradients, glows, textures, faux depth, or skeuomorphic paper.** Narrow documented exceptions are limited to labelled continuous data scales, full-screen blurred painting stage backdrops, and [AI Activity Moments](#ai-activity-moments-bounded-atmospheric-exception).
- **Dead touch targets or redundant toasts for visible in-place outcomes.**
- **The same role holding different values in different files.** On finding a divergence, converge on one token; do not copy one of them over the other.
- **"Desktop has it" as a reason.** The test is whether the thing is serialized: serialized shapes (part JSON, DB schema, DTOs) must align; values, interaction, and visuals may diverge. State the real reason in the commit, and check whether the desktop code is dead before aligning to it. See [Universal Package](docs/references/universal-package.md).
- **Working around `check.ts`.** What it blocks is a real problem, not noise.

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

`pnpm design:sync` syncs icons only. `packages/design-tokens/src/styles/` and `scripts/theme-contract.ts` are mobile-owned in both names and values: no token name is ever serialized between the two apps, so there is no contract to align — only a presentation layer that would diverge. Restoring the sync would reinstate every deleted name.

## Seeing The Current State

The Storybook `Foundations/*` stories render the full palette, semantic groups, surface/foreground pairs, the type scale, weights, radii, and border tiers on device. After changing a token, look there rather than reading CSS.

`packages/ui/stories/foundations/tokens.ts` holds the list those stories read, and `__tests__/tokens.test.ts` checks it against the build output — a misspelled name does not throw at runtime, it just renders a placeholder, and that test is the only thing that catches it.
