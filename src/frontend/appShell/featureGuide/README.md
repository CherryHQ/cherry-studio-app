# Feature Guide

App-wide adapter for decoupled in-app onboarding tours and formal-release upgrade guides.

- Business features interact only through the root barrel (`@/frontend/appShell/featureGuide`):
  `FeatureGuideTarget`, `useGuideScope`, `useRecordGuideAction`, and `useFeatureGuideController`.
- Pure version reconciliation, cross-version multi-guide batching, target deduplication, and
  state transitions live in `src/shared/featureGuide`.
- Visual rendering (`FeatureGuideOverlay`, `GuideTarget`) lives in `@cherrystudio/ui/components`.
- This module never imports `src/frontend/features/**` or sibling app-shell gate modules. The
  composition root (`src/app/_layout.tsx`) injects persistence (`GuideStoragePort`) and startup
  admission signals.
- Guides target formal release versions only (no OTA revision tracking). Cross-version jumps queue
  every missed release guide in chronological order inside `pendingGuideIds`.
