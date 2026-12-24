const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

const SERVICE_NAME = 'com.oney.WebRTCModule.MediaProjectionService';

module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    mod.modResults.manifest.$['xmlns:tools'] ??= 'http://schemas.android.com/tools';
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const services = (application.service ??= []);
    if (!services.some((service) => service.$['android:name'] === SERVICE_NAME)) {
      services.push({ $: { 'android:name': SERVICE_NAME, 'tools:node': 'remove' } });
    }
    return mod;
  });
