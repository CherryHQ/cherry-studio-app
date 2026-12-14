# Avatar

This module resolves stored photos, custom provider marks, agent emoji, and the app logo.
CherryUI owns `Avatar`, `BrandAvatar` and `IdentityAvatar`, including frames, cropping,
contrast and edit badges. Built-in provider artwork passes through `fitProviderIcon` in the
icon registry. A custom logo or a model-specific canvas keeps its native proportions.

## Public Interface

- `ProviderAvatar` shows a provider's uploaded avatar, then falls back to `ProviderBrandAvatar`.
- `ProviderBrandAvatar` resolves a provider's built-in logo and generated-initial fallback only;
  creation and detail forms use it as the fallback beneath a pending upload.
- `ModelAvatar` resolves a model icon from its model and provider records. When neither the model
  nor its maker has an icon, the hosting provider's uploaded avatar outranks its built-in logo.
  Compact identity rows can request `artwork="brand"` to prefer the model maker's original mark
  and its shared logo inset; model-specific artwork remains the default and the fallback when no
  maker mark exists.
- `AgentAvatar` renders an Agent's image, then explicit desktop emoji or a persisted emoji avatar,
  then the name's initial on the neutral fallback fill, which stays empty for an unnamed draft. It
  stays round across these presentations. Data-URL images, including Team portraits, use memory
  caching only; ordinary persisted avatar URIs retain their existing cache policy.
- `AvatarImagePicker` owns the shared camera/library and square-crop interaction while leaving
  persistence to its caller.
- `ProfileAvatarImage` resolves the persisted user avatar. Wrap it in `Profile.EditableAvatar`
  inside `AvatarImagePicker` to show the shared camera badge when editing.

Callers outside this module import from `@/frontend/components/Avatar`. Uploaded provider avatars
are read and written through `@/frontend/hooks/useProviderAvatar`, whose shared store keeps every
mounted avatar in sync after an edit; the files themselves are owned by the backend providers
module.
