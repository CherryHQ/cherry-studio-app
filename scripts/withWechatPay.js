const fs = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const WECHAT_PACKAGE_NAME = 'com.tencent.mm';

function resolveAndroidPackage(config) {
  const packageName = config.android?.package?.trim();
  if (!packageName) {
    throw new Error('withWechatPay requires config.android.package to be set.');
  }
  return packageName;
}

function buildWxPayEntryActivitySource(packageName) {
  return [
    `package ${packageName}.wxapi`,
    '',
    'import android.app.Activity',
    'import android.content.Intent',
    'import android.os.Bundle',
    'import expo.modules.wechatpay.WechatPayBridge',
    '',
    'class WXPayEntryActivity : Activity() {',
    '  override fun onCreate(savedInstanceState: Bundle?) {',
    '    super.onCreate(savedInstanceState)',
    '    WechatPayBridge.handleEntryIntent(this, intent)',
    '    finish()',
    '  }',
    '',
    '  override fun onNewIntent(intent: Intent) {',
    '    super.onNewIntent(intent)',
    '    setIntent(intent)',
    '    WechatPayBridge.handleEntryIntent(this, intent)',
    '    finish()',
    '  }',
    '}',
    '',
  ].join('\n');
}

function buildWxEntryActivitySource(packageName) {
  return [
    `package ${packageName}.wxapi`,
    '',
    'import android.app.Activity',
    'import android.content.Intent',
    'import android.os.Bundle',
    '',
    'class WXEntryActivity : Activity() {',
    '  override fun onCreate(savedInstanceState: Bundle?) {',
    '    super.onCreate(savedInstanceState)',
    '    finish()',
    '  }',
    '',
    '  override fun onNewIntent(intent: Intent) {',
    '    super.onNewIntent(intent)',
    '    setIntent(intent)',
    '    finish()',
    '  }',
    '}',
    '',
  ].join('\n');
}

function addWechatCallbackActivity(activities, activityName, packageName) {
  const hasActivity = activities.some((activity) => activity.$?.['android:name'] === activityName);
  if (!hasActivity) {
    activities.push({
      $: {
        'android:name': activityName,
        'android:exported': 'true',
        'android:launchMode': 'singleTop',
        'android:taskAffinity': packageName,
        'android:theme': '@android:style/Theme.Translucent.NoTitleBar',
      },
    });
  }
}

module.exports = (config) => {
  const packageName = resolveAndroidPackage(config);
  const payEntryActivityName = `${packageName}.wxapi.WXPayEntryActivity`;
  const entryActivityName = `${packageName}.wxapi.WXEntryActivity`;

  config = withAndroidManifest(config, (mod) => {
    const queries = (mod.modResults.manifest.queries ??= []);
    const hasWechatQuery = queries.some((query) =>
      query.package?.some((pkg) => pkg.$?.['android:name'] === WECHAT_PACKAGE_NAME),
    );
    if (!hasWechatQuery) {
      queries.push({ package: [{ $: { 'android:name': WECHAT_PACKAGE_NAME } }] });
    }

    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const activities = (application.activity ??= []);
    addWechatCallbackActivity(activities, payEntryActivityName, packageName);
    addWechatCallbackActivity(activities, entryActivityName, packageName);

    return mod;
  });

  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const targetPackage = resolveAndroidPackage(mod);
      const packagePath = targetPackage.split('.').join('/');
      const directory = path.join(
        mod.modRequest.platformProjectRoot,
        'app/src/main/java',
        packagePath,
        'wxapi',
      );
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(
        path.join(directory, 'WXPayEntryActivity.kt'),
        buildWxPayEntryActivitySource(targetPackage),
        'utf8',
      );
      await fs.writeFile(
        path.join(directory, 'WXEntryActivity.kt'),
        buildWxEntryActivitySource(targetPackage),
        'utf8',
      );
      return mod;
    },
  ]);
};
