import { assertDraftOnlyScript } from './publishGate';
import type { BrowserActionErrorCode, SiteId } from './types';

export const BRIDGE_MESSAGE_CHANNEL = 'cherry-agent-browser-v1';

export type BridgeEvalResponseMessage = {
  channel: typeof BRIDGE_MESSAGE_CHANNEL;
  type: 'eval_result';
  requestId: string;
  ok: boolean;
  finalUrl: string;
  title: string;
  data?: unknown;
  errorCode?: BrowserActionErrorCode;
  errorMessage?: string;
};

export type BridgeStorageClearedMessage = {
  channel: typeof BRIDGE_MESSAGE_CHANNEL;
  type: 'storage_cleared';
  requestId: string;
  origin: string;
  ok: boolean;
};

export type BridgeInboundMessage = BridgeEvalResponseMessage | BridgeStorageClearedMessage;

/**
 * Wraps an in-page adapter or extraction script so it runs safely inside iOS WKWebView /
 * Android WebView and posts a single correlated JSON envelope via `ReactNativeWebView.postMessage`.
 * Never reads or returns `document.cookie`.
 */
export function buildEvalWrapperScript(requestId: string, scriptBody: string): string {
  const safeId = JSON.stringify(requestId);
  const safeChannel = JSON.stringify(BRIDGE_MESSAGE_CHANNEL);
  return `(function(){
  var reqId = ${safeId};
  var channel = ${safeChannel};
  function send(payload) {
    try {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    } catch (_e) {}
  }
  Promise.resolve().then(function() {
    return (async function() {
${scriptBody}
    })();
  }).then(function(result) {
    if (result && typeof result === 'object' && result.__cherryGateError) {
      send({
        channel: channel,
        type: 'eval_result',
        requestId: reqId,
        ok: false,
        finalUrl: String(location.href || ''),
        title: String(document.title || ''),
        errorCode: String(result.__cherryGateError),
        errorMessage: String(result.message || result.__cherryGateError)
      });
      return;
    }
    send({
      channel: channel,
      type: 'eval_result',
      requestId: reqId,
      ok: true,
      finalUrl: String(location.href || ''),
      title: String(document.title || ''),
      data: result === undefined ? null : result
    });
  }).catch(function(err) {
    send({
      channel: channel,
      type: 'eval_result',
      requestId: reqId,
      ok: false,
      finalUrl: String(location.href || ''),
      title: String(document.title || ''),
      errorCode: 'script_error',
      errorMessage: err && err.message ? String(err.message) : String(err || 'Script error')
    });
  });
  true;
})();`;
}

/**
 * Wraps a draft-only fill script body for replay inside the visible User Preview & Takeover
 * WebView so the user sees the pre-filled editor fields before personally tapping Publish.
 * Always re-validates the hard draft-only invariant before wrapping.
 */
export function buildDraftReplayScript(site: SiteId, scriptBody: string): string {
  assertDraftOnlyScript(site, scriptBody);
  return `(function(){
  Promise.resolve().then(function() {
    return (async function() {
${scriptBody}
    })();
  }).catch(function() {});
  true;
})();`;
}

/**
 * Tier-3 general persistent WebView readability & gate detection script.
 * Extracts main article/body text and flags login walls or CAPTCHA gates without bypassing them.
 */
export function buildGeneralPageExtractScript(maxChars = 24_000): string {
  return `
  var clean = function(v) { return String(v || '').replace(/\\s+/g, ' ').trim(); };
  var href = String(location.href || '');
  var title = clean(document.title);
  var bodyText = clean(document.body ? document.body.innerText : '');
  var captchaRe = /recaptcha|hcaptcha|turnstile|geetest|captcha|滑块验证|人机验证|安全验证|拖动滑块|verify you are human/i;
  var riskRe = /访问受限|请求过于频繁|账号异常|安全风控|rate limit|temporarily blocked|access denied/i;
  var loginRe = /登录后查看|请先登录|扫码登录|立即登录|sign in to continue|log in to view|login required/i;
  var hasPasswordField = Boolean(document.querySelector('input[type="password"]'));
  if (captchaRe.test(title + ' ' + bodyText.slice(0, 1200))) {
    return { __cherryGateError: 'captcha_required', message: 'Verification challenge detected; manual user verification required.' };
  }
  if (riskRe.test(title + ' ' + bodyText.slice(0, 1200)) && bodyText.length < 600) {
    return { __cherryGateError: 'risk_control_blocked', message: 'Site risk-control or rate limit page detected.' };
  }
  if ((hasPasswordField || /\\/(login|signin|passport|auth)\\b/i.test(href) || loginRe.test(bodyText.slice(0, 800))) && bodyText.length < 900) {
    return { __cherryGateError: 'login_required', message: 'Authentication wall detected; sign in via Agent Browser to continue.' };
  }
  var root = document.querySelector('article, main, [role="main"], .article, .post-content, #content') || document.body;
  var text = clean(root ? root.innerText : bodyText);
  var truncated = text.length > ${maxChars};
  return {
    url: href,
    title: title || href,
    content: truncated ? text.slice(0, ${maxChars}) : text,
    truncated: truncated
  };
`;
}

/**
 * Clears origin-scoped web storage (localStorage, sessionStorage, client-accessible cookies)
 * inside the active WebView origin for per-domain session reset.
 */
export function buildDomainStorageClearScript(requestId: string): string {
  const safeId = JSON.stringify(requestId);
  const safeChannel = JSON.stringify(BRIDGE_MESSAGE_CHANNEL);
  return `(function(){
  try { window.localStorage && window.localStorage.clear(); } catch (_e) {}
  try { window.sessionStorage && window.sessionStorage.clear(); } catch (_e) {}
  try {
    var names = String(document.cookie || '').split(';');
    for (var i = 0; i < names.length; i++) {
      var eq = names[i].indexOf('=');
      var key = (eq > -1 ? names[i].slice(0, eq) : names[i]).trim();
      if (!key) continue;
      document.cookie = key + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/';
      var parts = location.hostname.split('.');
      for (var p = 0; p < parts.length - 1; p++) {
        var domain = '.' + parts.slice(p).join('.');
        document.cookie = key + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=' + domain;
      }
    }
  } catch (_e) {}
  try {
    if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        channel: ${safeChannel},
        type: 'storage_cleared',
        requestId: ${safeId},
        origin: String(location.origin || ''),
        ok: true
      }));
    }
  } catch (_e) {}
  true;
})();`;
}

/**
 * Wraps a draft-only fill script body for replay inside the visible User Preview & Takeover
 * WebView so the user sees the pre-filled editor fields before personally tapping Publish.
 * Always re-validates the hard draft-only invariant before wrapping.
 */
export function buildDraftReplayScript(site: SiteId, scriptBody: string): string {
  assertDraftOnlyScript(site, scriptBody);
  return `(function(){
  Promise.resolve().then(function() {
    return (async function() {
${scriptBody}
    })();
  }).catch(function() {});
  true;
})();`;
}

export function parseBridgeMessage(rawData: string): BridgeInboundMessage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawData);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (record.channel !== BRIDGE_MESSAGE_CHANNEL) return null;
  if (typeof record.requestId !== 'string' || !record.requestId) return null;

  if (record.type === 'eval_result') {
    return {
      channel: BRIDGE_MESSAGE_CHANNEL,
      type: 'eval_result',
      requestId: record.requestId,
      ok: record.ok === true,
      finalUrl: typeof record.finalUrl === 'string' ? record.finalUrl : '',
      title: typeof record.title === 'string' ? record.title : '',
      data: record.data,
      ...(typeof record.errorCode === 'string'
        ? { errorCode: record.errorCode as BrowserActionErrorCode }
        : {}),
      ...(typeof record.errorMessage === 'string' ? { errorMessage: record.errorMessage } : {}),
    };
  }

  if (record.type === 'storage_cleared') {
    return {
      channel: BRIDGE_MESSAGE_CHANNEL,
      type: 'storage_cleared',
      requestId: record.requestId,
      origin: typeof record.origin === 'string' ? record.origin : '',
      ok: record.ok === true,
    };
  }

  return null;
}
