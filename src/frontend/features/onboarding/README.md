# First-use onboarding

New installations go through welcome (with an inline privacy policy checkbox) and account login,
with secondary options to configure a custom BYOK provider or skip setup into the main app.
`app.onboarding.status` persists the resume point. Successful sign-in completes onboarding and
adopts any eligible Cloud default model; skipping opens the main app directly. Previously
completed/skipped users and installations with saved models or Sessions retain their entry.

## Presentation

`components/OnboardingPage` owns first-use framing over CherryUI's `FirstUse`. Welcome and login
share one `OnboardingPage` instance so tapping **Get started** shrinks and docks the welcome
artwork into the upper-left slot while the login step appears.
Provider selection and connection mount the existing provider components inside this frame. The
`content` variant leaves scrolling, content insets and keyboard handling with those components.
Account/profile selection still belongs to its SDK/OS owners; device permissions and background
run guidance remain on-demand outside onboarding. Settings retain their ordinary presentation.

The supplied welcome artwork is reused as artwork. On **Get started**, the same rendered mark
shrinks from its measured hero position to the measured upper-left slot while the login content
appears. Only transform and opacity animate, on the UI thread. The transition is 250 ms, retargets
the current value on interruption, and docks immediately with Reduce Motion. Returning from a later
stage or restoring an interrupted setup starts with the mark already docked. All pages support
light/dark tokens, scrolling text and safe areas. Provider/model catalogs keep virtualized lists.

## Behavior and boundaries

- `FirstUseGate` and the privacy gate share installation eligibility. A fresh installation sees the
  welcome screen with an inline privacy agreement row (checked by default for new users, retaining
  the saved preference). Privacy consent is persisted only when the user commits an action on the
  login step (sign-in, BYOK provider setup, private deployment inspection, or **Set up later**),
  aligning new-install analytics activation with desktop. Existing users still receive
  policy-update dialogs through `PrivacyConsentGate`. A failed write keeps the current step
  actionable.
- Legacy persisted statuses (`privacy`, `permissions`, `notifications`, `pending`) resolve to the
  login step once privacy has been recorded, or back to welcome if privacy consent is pending.
- Login/profile switching remains in the account module; this feature supplies only its first-use
  entry and consumes the shared account form, submission and error reporter.
- A successful sign-in saves `completed` before opening the main app. Skipping onboarding saves
  `skipped` before opening the main app. Provider and model configuration remains available in
  settings.
- `OnboardingModelList` uses the existing `ModelPickerList` and CherryUI `SearchField` to present
  model candidates with provider groups, model avatars, chat badges, and selection marks.
  Discovery candidates may be unsaved or disabled, so onboarding retains its own model data source
  instead of using the picker's enabled-model query. Saving disables the shared list and search.
  The user confirms their model selection before saving.
- Provider routes compose the original `ProviderCatalogContent` and `ProviderConfiguration` with
  the first-use header, step progress and continuation. Provider fields, account actions, connection
  checks and catalog grouping have one implementation in settings/provider. Custom-provider
  navigation guards and creation still use the existing controllers. Model selection retains this
  feature's presentation. Shared connection view types live in `frontend/types/providerConfiguration.ts`.
  Credentials never travel in route parameters.
- Model preparation keeps cancellable remote listing, saved-model fallback and manual IDs. Confirming
  a model saves its default and binds the seeded Agent before opening draft chat, without sending a
  chat probe. Provider credentials and model-list errors retain their original owners and recovery.
  Cancellation/blur prevents unfinished setup from navigating; account-supplied catalogs remain read-only.

`components/LogoDraw` owns the original welcome draw animation. The first welcome entry plays it;
Start settles the drawing immediately and the page owns the existing measured dock transition.
Reduced motion shows the complete artwork and docks without movement. Buttons remain available
throughout.
