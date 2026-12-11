# UI Development

This guide defines shared component ownership and the component-composition workflow. Visual and
motion decisions follow the [Design Spec](../../DESIGN.md); current component behavior and platform
boundaries live in [UI Components](../references/ui-components.md).

## Start With CherryUI

Check [UI Capabilities](../references/ui-capabilities.md) first for the public export map and
guardrails, then read the relevant section of `packages/ui/README.md` before creating a product
interaction primitive. Product code imports shared components from the component-only entry point:

```tsx
import { Button, Section, TextField } from '@cherrystudio/ui/components';
```

Keep a component feature-local when its state, language, or interaction belongs to one business
workflow. Move it into CherryUI only when it is reusable across independent features and fits the
package's platform-neutral interaction ownership.

When CherryUI lacks a qualifying reusable component, implement it in CherryUI and keep the component
and feature integration in the same PR by default. Only when the user explicitly requests a stack
or layered PRs, place the component in a bottom PR and the dependent feature integration above it.
Follow [Git Workflow](./git-workflow.md) for the opt-in stack workflow.

When an implementation differs between iOS and Android, follow
[Platform Variants](../references/naming-conventions.md#platform-variants): keep the full component
family in its own directory and use matching `.ios.tsx` and `.android.tsx` files.

When a target combines tap, long press, scrolling, app-defined pan, or native text selection, also
read [Interaction And Gesture Arbitration](../references/interaction-and-gesture-arbitration.md).
It is a target design, not a statement that current components already satisfy the contract. Define
the eligible interactions and cancellation order before choosing a gesture implementation.

## Compose Component APIs

Use the project
[vercel-composition-patterns skill](../../.agents/skills/vercel-composition-patterns/SKILL.md)
when creating or substantially changing a reusable React component API. In particular:

- compose explicit variants instead of accumulating boolean mode props;
- use compound components and children for structural composition;
- keep state implementation inside providers behind a stable state/actions/meta interface;
- lift shared state to the provider that owns all consumers; and
- use React 19 ref and context APIs in new or substantially changed component APIs.

Apply this rule prospectively. Do not migrate an untouched `forwardRef` component as incidental work.
Render callbacks remain appropriate when a parent must supply item data, such as a virtualized
list's `renderItem`.

## Own Layout At The Container Boundary

A container owns the placement of its immediate children: flow, alignment, external spacing,
content insets, and constraints imposed by the available region. A child owns its intrinsic
content, internal spacing, surface, typography, and interactions. Natural child-size changes still
participate in layout; a child must not reach outward with margins, offsets, or parent-specific
positioning to arrange its siblings.

- Put sibling spacing on their common container with `gap` or container padding. Do not distribute
  half of a gap across child margins.
- Keep reusable content components free of screen and list gutters. The screen, list, grid, or row
  frame that places them owns those external insets.
- Do not repeat a child's private padding or internal dimensions as a magic number in its parent.
  When parent behavior genuinely needs child geometry, prefer measured size; otherwise expose the
  smallest explicit layout contract from the child owner and derive the parent value from it.
- A composition component owns the ordering and spacing of the parts it combines. Individual parts
  own only their internal presentation and interaction unless their public API explicitly states a
  layout role.
- In a virtualized list, keep viewport and content insets at the list boundary, row placement in a
  list-owned row frame, and rendered item content below that frame. Size estimates and anchoring
  must include the row frame without teaching item content about virtualization.

This complements the single-owner spacing rule in [`DESIGN.md`](../../DESIGN.md#shape-and-spacing):
the visual specification defines how spacing is chosen, while this guide defines which component
owns it.

## One-Hero & Visual Noise Purge Checklist

- Give each screen one hero object. Keep support controls visually subordinate.
- Collapse secondary configuration into an `AnchoredDrawer` or an inline swap at its trigger.
  `AnchoredDrawer` keeps its subtree mounted while closed, preserving state such as form inputs.
  `DisclosureContent` unmounts its content once closed.
- Remove redundant trailing chevrons and decorative micro-copy. Keep cues that explain an action.
- Keep avatars and covers clear of overlaid text and badges. Place essential labels beside the image.
- Use in-place feedback for visible outcomes. Skip a toast that repeats the same result.

## Report Outcomes

Choose feedback from this four-level hierarchy by whether the user can already see the result, must
follow live progress, or needs to take action:

1. **In-place visual confirmation with optional haptics.** Confirm visible or reversible actions on
   the affected control or row. Examples include copying a message, toggling a switch, switching
   models, and checking a provider connection. The control can acknowledge a tap. The operation
   owner signals success, warning, or error when it knows the outcome.
2. **Live inline activity & progress.** For AI thinking, web search, tool execution, attachment
   import, and image generation, communicate real-time state inline with gentle motion so the user
   stays in reading flow without modal interruption.
3. **Transient floating toast.** Reserve `toast` for invisible outcomes that lack an in-place
   confirmation, cross-surface updates, or immediate undoable actions (`success` for a completed
   change, `danger` for a repeatable failure). Prefer concise copy and short duration (~2s for plain
   confirmations; longer when actionable). A failure title on its own is never an alert.
4. **Inline `ContentState`, transcript message parts, and blocking `alert` / `Dialog`.**
   - A screen that cannot load, or has nothing to show, renders `ContentState` inline with a retry
     action when the load can be repeated.
   - A failure that belongs to a transcript renders inline as a message part; see
     [Agent Protocol](../references/agent/agent-protocol.md#errors).
   - `alert.show` is reserved for text the user has to read before continuing: validation that blocks
     a submit, diagnostic detail the user explicitly asked for such as a connection or model check,
     and permission guidance. Use `alert.confirm`, `alert.prompt`, or `Dialog` only when the user
     must decide.
   - Backend `message` strings are diagnostic and are never displayed inline. Translate from the
     closed code instead; a detail sheet the user opens on purpose may show them verbatim.

## Acceptance

- Shared controls retain accessible labels, states, scalable text, and usable platform fallbacks.
- Competing gestures have one documented winner and cancelled interactions do not fire on release.
- Feature components keep business state and translations outside CherryUI.
- User-visible copy follows [Internationalization](./internationalization.md), including
  accessibility labels, supported locales, interpolation, and language-aware formatting.
- Outcome feedback follows [Report Outcomes](#report-outcomes): in-place morphs and live inline
  progress avoid redundant toasts, toasts cover invisible or undoable outcomes, and alerts are
  reserved for text that must be read or a decision.
- Containers own external placement and reusable children do not carry screen-specific gutters.
- **Interaction feel acceptance:**
  - **Immediate `0ms` press-in feedback** responds on pointer down and clears cleanly on
    cancellation (scroll, drag, pointer-leave, or momentum stop).
  - **Mid-flight interruption and continuity:** rapid open/close or keyboard transitions never jump,
    freeze, or drop input focus.
  - **Scroll and streaming coexistence:** user scroll immediately takes precedence over auto-scroll
    and cancels pending taps.
  - **Feedback accuracy:** outcomes bind to the exact item acted on, failures never flash success,
    and in-place confirmations are not duplicated by toasts.
  - **Graceful degradation:** reduced-motion and silent-haptic modes remain complete, operable, and
    self-explanatory, with target-specific adaptation owned by the interaction component.
- **Visual self-verification:** when authorized for device runs, exercise changed flows with
  `pnpm verify:device run --flow <flow>` (bare `pnpm verify:device` only prints help; see
  [Parallel Device Testing](./parallel-device-testing.md)) across Light, Dark, and Reduce Motion —
  check clipping/alpha leaks, z-index occlusion, contrast, micro-copy noise, and theme parity.
