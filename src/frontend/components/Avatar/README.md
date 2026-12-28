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
- `AgentAvatar` unifies Agent avatar presentation across `list`, `detail`, and `mirror`
  variants: resolved image, bundled image, Cherry IP vector preset (`cherry-ip:<outfit>[:<color>]`
  via `CherryIpAvatar`), configured emoji, or the empty-avatar fallback (red `mochi`). List and
  detail variants render bare without neutral background fills or borders; `list` defaults to static
  while `detail` and `mirror` default to animated. The `mirror` variant renders inside
  `AvatarMirror`, reacts to tap and live conversation states, and keeps Data-URL images on
  memory-only caching.
- `CherryIpAvatar` (exported from `@cherrystudio/ui/components`) renders the 11 minimal-flat Cherry
  IP characters and 8 palettes using `react-native-svg` from `@cherrystudio/cherry-avatar`,
  adapting to dark mode, OS Reduce Motion, and app foreground state, and accepts `reactionTrigger`
  for interactive gaze glances.
- `AgentAvatarButton` is the shared entry for creation and editing. It dismisses the form
  keyboard before opening the sheet. The form owns the current avatar and updates the draft
  or schedules a save only when the user makes a selection.
- `AgentAvatarPickerSheet` always opens on the animated character and palette controls,
  preserving the current avatar in the preview. Randomizing or picking a character or color
  keeps the sheet open. Camera, photos and emoji are secondary actions. The optional
  `emojiPicker` slot presents [EmojiPicker](../EmojiPicker/README.md) in the same sheet.
  Back returns to the character controls without changing the avatar. Selecting an emoji
  closes the sheet. `onSelectAvatar` returns a validated emoji or serialized preset, and
  `onSelectImage` returns a photo URI.
- `deriveCherryIpStateFromMessage` maps mobile message status and streaming parts to a semantic
  `CherryIpState`.
- `AvatarImagePicker` owns the shared camera/library and square-crop interaction while leaving
  persistence to its caller.
- `ProfileAvatarImage` resolves the persisted user avatar. Wrap it in `Profile.EditableAvatar`
  inside `AvatarImagePicker` to show the shared camera badge when editing.

Callers outside this module import from `@/frontend/components/Avatar`. Uploaded provider avatars
are read and written through `@/frontend/hooks/useProviderAvatar`, whose shared store keeps every
mounted avatar in sync after an edit; the files themselves are owned by the backend providers
module.
