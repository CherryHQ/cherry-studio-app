import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const androidModuleSource = readFileSync(
  resolve(__dirname, '../android/src/main/java/expo/modules/agentbrowser/AgentBrowserModule.kt'),
  'utf8',
);

function section(startMarker: string, endMarker: string) {
  const start = androidModuleSource.indexOf(startMarker);
  expect(start).toBeGreaterThan(-1);
  const end = androidModuleSource.indexOf(endMarker, start + startMarker.length);
  expect(end).toBeGreaterThan(start);
  return androidModuleSource.slice(start, end);
}

describe('AgentBrowserModule Android isolation contract', () => {
  test('open gates only on MULTI_PROFILE and destroys WebView if setProfile fails', () => {
    const openFn = section('AsyncFunction("open")', 'OnActivityResult');
    expect(openFn).toContain('WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)');
    expect(openFn).not.toContain('DELETE_BROWSING_DATA');
    expect(openFn).toContain('ERR_BROWSER_MULTI_PROFILE_UNSUPPORTED');
    expect(openFn).toContain('ERR_BROWSER_INVALID_REQUEST');
    expect(openFn).toContain('ERR_BROWSER_ACTIVITY_UNAVAILABLE');
    expect(openFn).toContain('ERR_BROWSER_WEBVIEW_UNAVAILABLE');
    expect(openFn).toContain('ERR_BROWSER_PROFILE_INIT_FAILED');
    expect(openFn).toContain('WebViewCompat.setProfile(page, name)');
    expect(openFn).toContain('runCatching { page.destroy() }');
  });

  test('clearData requires MULTI_PROFILE and falls back to webStorage and cookieManager', () => {
    const clearFn = section('AsyncFunction("clearData")', 'OnDestroy');
    expect(clearFn).toContain('WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)');
    expect(clearFn).toContain('ERR_BROWSER_MULTI_PROFILE_UNSUPPORTED');
    expect(clearFn).toContain('ERR_BROWSER_BUSY');
    expect(clearFn).toContain('ERR_BROWSER_CLEAR_DATA_FAILED');
    expect(clearFn).toContain('WebViewFeature.DELETE_BROWSING_DATA');
    expect(clearFn).toContain('WebStorageCompat.deleteBrowsingData');
    expect(clearFn).toContain('isolatedProfile.webStorage.deleteAllData()');
    expect(clearFn).toContain('isolatedProfile.cookieManager');
    expect(clearFn).toContain('cookies.removeAllCookies');
    expect(clearFn).toContain('cookies.flush()');
  });
});
