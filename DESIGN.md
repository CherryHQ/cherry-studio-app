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

#### Optical Material Constitution

Reserve animated optical material for four focal slots, bounded by the surface they belong to.

| Focal slot | Scope |
|---|---|
| **Composer** | The input surface during direct composer interaction |
| **Voice** | The live voice surface during capture or playback |
| **Active Thinking** | The current pending or reasoning indicator during Agent activity |
| **Attention Frame** | The perimeter of the element that currently requires attention |

- **Light.** Use multiply blending and restrained refraction to prevent highlights from clipping
  to white and preserve a legible edge.
- **Dark.** Use controlled emission within the slot and preserve contrast against the reading
  surface.
- **Zero-Cost Default and Reduce Motion.** Mount zero Skia canvases on settled transcript rows.
  The `default` material mode and system Reduce Motion enforce the same zero-canvas rule across
  all four slots. Keep status legible with static, token-backed cues.

**Active Energy Signal.** Composer → Voice → Thinking → Settled quiet prose. Carry a consistent
activity cue between the stages a turn actually uses. Each stage yields as the next takes over,
and the signal ends when the response settles into prose.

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

### Sensory Choreography Matrix

Use the primitive that owns the interaction and its shared `@cherrystudio/ui/motion` tokens.
Semantic haptics use `@cherrystudio/ui/haptics` on a commit or detent frame. Keep `onPressIn`
visual only.

| Interaction | CherryUI primitive | Motion token | Semantic haptic frame | Reduce Motion fallback |
|---|---|---|---|---|
| Tactile Press | `TactilePressable` / `Button` | `pressMotion` | Optional `selection` or `light` on press commit | Immediate pressed state without scale |
| In-Place Morph | `MorphSlot` | `spring.morph` + `duration.fast` | Optional haptic on the initiating action's commit | Instant swap in the same slot |
| Anchored Inhale Drawer | `AnchoredDrawer` | `spring.settle` | Optional `light` on committed toggle | Immediate reveal or collapse at the anchor |
| Detent / Slide-to-Confirm | `SlideToConfirm` | `spring.settle` + release `velocity` | One `medium` at the confirming detent or on direct activation | Direct confirmation button |
| Active Ambient | Focal slots / `MessagePart.Pending` | `ambientMotion` | Silent | Static activity indicator without an optical canvas |

### Implementation Guardrails

`pnpm lint` enforces shared `@cherrystudio/ui/motion` tokens, `scheduleOnRN`, implicit native Reanimated deps, Reduce Motion handling, UI-thread transforms (`no-layout-animated-style`), and `no-press-in-trigger` haptics. Beyond lint:

- Run animations on the UI or GPU thread (`>= 60fps`, scaling natively to `90Hz / 120Hz+` without fixed caps).
- Never start entrances from `scale(0)` (enter from `~0.9–0.96` with `opacity: 0`), and never slide peer tabs (preserve spatial equality).
- Document custom non-shared motion treatments (purpose, trigger, owner, interruption, reduced-motion result) beside the owning component.

### Haptics

Use semantic intents from `@cherrystudio/ui/haptics` (`selection`, `light`, `medium`, `success`, `warning`, `error`): trigger on the exact commit or detent frame (never `onPressIn`, passive scroll, or unprompted entrances), and always pair with standalone visual/accessible cues.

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

`pnpm design:sync` syncs icons only. `packages/design-tokens/src/styles/` and `scripts/theme-contract.ts` are mobile-owned in both names and values: no token name is ever serialized between the two apps, so there is no contract to align — only a presentation layer that would diverge. Restoring the sync would reinstate every deleted name.

## Seeing The Current State

The Storybook `Foundations/*` stories render the full palette, semantic groups, surface/foreground pairs, the type scale, weights, radii, and border tiers on device. After changing a token, look there rather than reading CSS.

`packages/ui/stories/foundations/tokens.ts` holds the list those stories read, and `__tests__/tokens.test.ts` checks it against the build output — a misspelled name does not throw at runtime, it just renders a placeholder, and that test is the only thing that catches it.
