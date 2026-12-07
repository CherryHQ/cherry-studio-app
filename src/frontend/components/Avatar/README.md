# Avatar

This module owns the app-level avatar adapters shared across independent pages. CherryUI's
`Avatar` owns generic shape, clipping, image, fallback, and badge composition; this module resolves
Cherry product data and presentation rules before composing that primitive.

## Public Interface

- `BrandAvatar`, `BrandAvatarIcon`, and `BrandAvatarPhoto` apply provider/model brand fallback and
  icon inset rules. Lists use the default `rounded` frame with the shared `rounded-md` radius;
  detail, creation, and connection forms pass `circle`. The frame owns clipping. Provider artwork
  with its own background fills the frame; transparent marks use shape-specific insets, and
  first-character backgrounds fill the frame. `BrandAvatarIcon` accepts a resolved light/dark
  source pair so aliases and model-to-provider fallbacks share the actual artwork's layout.
  OpenCode and MiMo compensate for their existing canvas padding at display time.
- `ProviderAvatar` shows a provider's uploaded avatar, then falls back to `ProviderBrandAvatar`.
- `ProviderBrandAvatar` resolves a provider's built-in logo and generated-initial fallback only;
  creation and detail forms use it as the fallback beneath a pending upload.
- `ModelAvatar` resolves a model icon from its model and provider records. When neither the model
  nor its maker has an icon, the hosting provider's uploaded avatar outranks its built-in logo.
  Compact identity rows can request `artwork="brand"` to prefer the model maker's original mark
  and its shared logo inset; model-specific artwork remains the default and the fallback when no
  maker mark exists.
- `AgentAvatar` renders an Agent's image, then explicit desktop emoji or a persisted emoji avatar,
  then the name's initial (or a neutral bot glyph when `fallback="bot"` is set, as for Team
  Agents when no cloud portrait is loaded or available) on the neutral fallback fill, which stays
  empty for an unnamed draft. It stays round across these presentations. Data-URL images,
  including Team portraits, use memory caching only; ordinary persisted avatar URIs retain their
  existing cache policy.
- `AvatarImagePicker` owns the shared camera/library and square-crop interaction while leaving
  persistence to its caller.
- `ProfileAvatarImage` resolves the persisted user avatar for display-only surfaces.
- `ProfileEditableAvatar` adds a camera or pencil badge for avatar-editing surfaces.

Callers outside this module import from `@/frontend/components/Avatar`. Uploaded provider avatars
are read and written through `@/frontend/hooks/useProviderAvatar`, whose shared store keeps every
mounted avatar in sync after an edit; the files themselves are owned by the backend providers
module.
