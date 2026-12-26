import { recordJavaScriptEntry } from './src/shared/core/logger/startupDiagnostics';
import './src/bootstrap/runtime/diagnosticRecording';

recordJavaScriptEntry();

/**
 * Expo entry point.
 *
 * Storybook and the app each register their own root component, so exactly one
 * of them may be imported — a static import of both would register twice, which
 * is why this branches on `require` rather than rendering a component.
 *
 * The flag needs the `EXPO_PUBLIC_` prefix to survive into the bundle: Babel
 * inlines only that prefix. A bare `STORYBOOK_ENABLED` reaches Metro (a Node
 * process) but never the app, which is how `.rnstorybook` sat unreachable —
 * `metro.config.js` reads the same name so the two halves cannot drift apart.
 */
if (process.env.EXPO_PUBLIC_STORYBOOK_ENABLED === 'true') {
  require('./.rnstorybook');
} else {
  startApp();
}

function startApp() {
  // Install reporting before Expo Router evaluates route modules and the root layout.
  const { recordSentryBreadcrumb } = require('./src/frontend/appShell/observability/startup');
  // Profile-owned stores open while route modules load, so the profile is chosen first.
  const { selectActiveProfile } = require('./src/bootstrap/profile/installationProfiles');
  try {
    selectActiveProfile();
  } catch (error) {
    recordSentryBreadcrumb('startup.failed');
    require('./src/bootstrap/profile/registerProfileFailure').registerProfileFailure(error);
    return;
  }

  recordSentryBreadcrumb('startup.router');
  require('expo-router/entry');
}
