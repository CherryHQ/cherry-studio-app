# Feature Guide

App-wide adapter for decoupled in-app first-use tours and formal-release upgrade guides.

- Business features interact only through the root barrel (`@/frontend/appShell/featureGuide`):
  `FeatureGuideTarget`, `useGuideScope`, and `useRecordGuideAction`.
- Pure version reconciliation, cross-version multi-guide batching, target deduplication, and
  state transitions live in `src/shared/featureGuide`.
- Visual rendering (`FeatureGuideOverlay`, `GuideTarget`) lives in `@cherrystudio/ui/components`.
- This module never imports `src/frontend/features/**` or sibling app-shell gate modules. The
  composition root (`src/app/_layout.tsx`) injects persistence (`GuideStoragePort`) and startup
  admission signals (`isInFirstUseFlow` from `useFirstUseAdmission()`).
- The initial catalog ships only the first-use `new-user` 3-step chat spotlight tour
  (`chat.agent_header`, `chat.composer_plus`, `nav.dock_more`). Formal-release upgrade guides
  (without OTA revision tracking) can be appended to `FEATURE_GUIDE_CATALOG` as releases ship;
  cross-version jumps queue every missed release guide in chronological order.
