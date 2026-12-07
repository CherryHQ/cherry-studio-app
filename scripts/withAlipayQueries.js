const { withAndroidManifest } = require('expo/config-plugins');

module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    const queries = (mod.modResults.manifest.queries ??= []);
    const exists = queries.some((query) =>
      query.intent?.some(
        (intent) =>
          intent.action?.some(
            (action) => action.$['android:name'] === 'android.intent.action.VIEW',
          ) && intent.data?.some((data) => data.$['android:scheme'] === 'alipays'),
      ),
    );
    if (!exists) {
      queries.push({
        intent: [
          {
            action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
            data: [{ $: { 'android:scheme': 'alipays' } }],
          },
        ],
      });
    }
    return mod;
  });
