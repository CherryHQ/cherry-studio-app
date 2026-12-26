# Startup

This App Shell module owns the startup readiness protocol that hides the native `expo-splash-screen`
once bootstrap and initial application content are ready.

The root layout consumes `StartupCoordinator` through `index.ts`. The profile failure root also
loads this entry before any profile-owned store can open. Keep route and account imports in
`startup/router`, which exports `StartupRouteReadyReporter` and `StartupChatInputMeasurement`.
Feature screens report content readiness through the exported hook without owning the global
startup lifecycle. Screens and providers read `useStartupCoverVisible` to defer post-launch UI
entrances or checks until the native splash has been dismissed; outside `StartupCoordinator` the
hook reports the splash as hidden.

The root layout uses `useAfterStartupIdle` for optional work that should also wait for an idle
callback or its timeout after splash dismissal.

Application update discovery and reminders live in the sibling
[appUpdate](../appUpdate/README.md) module and use the splash-visibility signal directly.
